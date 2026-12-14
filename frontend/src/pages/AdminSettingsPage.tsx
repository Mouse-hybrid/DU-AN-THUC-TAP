import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getErrorMessage } from "../api/client";
import { getOutletSettings, updateOutletSettings, type OutletSettings } from "../api/outlet";
import type { FlashMessage } from "../auth/storage";
import { Button } from "../components/Button";
import { AppShell } from "../components/AppShell";
import { StateCard } from "../components/StateCard";
import { Toast } from "../components/Toast";
import { createIdempotencyKey } from "../utils/idempotency";

function rateText(value: string): string {
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : "0";
}

/** Nhận "8", "7,5", "7.50"; null nếu không hợp lệ, âm hoặc quá 2 chữ số thập phân. */
function parseRate(text: string): number | null {
  const normalized = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Number(normalized);
}

type QrSendMode = OutletSettings["qr_send_mode"];

const MODES: { value: QrSendMode; title: string; description: string }[] = [
  {
    value: "DIRECT",
    title: "Gửi thẳng vào bếp",
    description: "Khách bấm gửi là món vào bếp ngay. Món sai thì nhân viên hủy như món đã gửi bếp.",
  },
  {
    value: "CONFIRM",
    title: "Chờ phục vụ xác nhận",
    description: "Món khách gọi nằm chờ; phục vụ xem lại rồi bấm Gửi bếp hoặc bỏ món.",
  },
];

/** Mã BIN ngân hàng theo NAPAS, dùng trong mã VietQR. */
const BANKS: [string, string][] = [
  ["970436", "Vietcombank"], ["970415", "VietinBank"], ["970418", "BIDV"], ["970405", "Agribank"],
  ["970407", "Techcombank"], ["970422", "MB Bank"], ["970416", "ACB"], ["970432", "VPBank"],
  ["970423", "TPBank"], ["970403", "Sacombank"], ["970441", "VIB"], ["970437", "HDBank"],
  ["970443", "SHB"], ["970448", "OCB"], ["970426", "MSB"],
];

/** Cài đặt vận hành của cửa hàng (quyền OUTLET_SETTINGS, mặc định quản lý). */
export function AdminSettingsPage() {
  const [settings, setSettings] = useState<OutletSettings | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState<QrSendMode | null>(null);
  const [toast, setToast] = useState<FlashMessage | null>(null);
  const [vatText, setVatText] = useState("0");
  const [serviceText, setServiceText] = useState("0");
  const [includeVat, setIncludeVat] = useState(false);
  const [taxSaving, setTaxSaving] = useState(false);
  const [taxError, setTaxError] = useState("");
  const [bankBin, setBankBin] = useState("");
  const [bankNo, setBankNo] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankSaving, setBankSaving] = useState(false);
  const [bankError, setBankError] = useState("");
  const [outletName, setOutletName] = useState("");
  const [outletAddress, setOutletAddress] = useState("");
  const [infoSaving, setInfoSaving] = useState(false);
  const [infoError, setInfoError] = useState("");

  const load = useCallback(async () => {
    setState("loading");
    try {
      const loaded = await getOutletSettings();
      setSettings(loaded);
      setVatText(rateText(loaded.vat_rate));
      setServiceText(rateText(loaded.service_charge_rate));
      setIncludeVat(loaded.prices_include_vat);
      setBankBin(loaded.bank_bin ?? "");
      setBankNo(loaded.bank_account_no ?? "");
      setBankName(loaded.bank_account_name ?? "");
      setOutletName(loaded.name);
      setOutletAddress(loaded.address ?? "");
      setState("ready");
    } catch (loadError) {
      setError(getErrorMessage(loadError));
      setState("error");
    }
  }, []);

  useEffect(() => {
    document.title = "Cài đặt cửa hàng · NOVA POS";
    void load();
  }, [load]);

  async function saveTax(event: FormEvent) {
    event.preventDefault();
    if (taxSaving) return;
    const vat = parseRate(vatText);
    const service = parseRate(serviceText);
    if (vat === null || vat > 20) return setTaxError("VAT từ 0 đến 20%, tối đa 2 chữ số thập phân.");
    if (service === null || service > 30) return setTaxError("Phí phục vụ từ 0 đến 30%, tối đa 2 chữ số thập phân.");
    setTaxError("");
    setTaxSaving(true);
    try {
      const saved = await updateOutletSettings({ vat_rate: vat, service_charge_rate: service, prices_include_vat: includeVat }, createIdempotencyKey());
      setSettings(saved);
      setVatText(rateText(saved.vat_rate));
      setServiceText(rateText(saved.service_charge_rate));
      setIncludeVat(saved.prices_include_vat);
      setToast({ message: "Đã lưu thuế và phí phục vụ. Áp cho đơn chưa yêu cầu thanh toán.", type: "success" });
    } catch (saveError) {
      setTaxError(getErrorMessage(saveError));
    } finally {
      setTaxSaving(false);
    }
  }

  async function saveInfo(event: FormEvent) {
    event.preventDefault();
    if (infoSaving) return;
    const name = outletName.trim();
    if (!name) return setInfoError("Nhập tên nhà hàng.");
    setInfoError("");
    setInfoSaving(true);
    try {
      const saved = await updateOutletSettings({ name, address: outletAddress.trim() }, createIdempotencyKey());
      setSettings(saved);
      setOutletName(saved.name);
      setOutletAddress(saved.address ?? "");
      setToast({ message: "Đã lưu thông tin nhà hàng.", type: "success" });
    } catch (saveError) {
      setInfoError(getErrorMessage(saveError));
    } finally {
      setInfoSaving(false);
    }
  }

  async function saveBank(event: FormEvent) {
    event.preventDefault();
    if (bankSaving) return;
    const no = bankNo.trim();
    if (no !== "" && (!bankBin || !/^[0-9A-Za-z]{1,19}$/.test(no))) return setBankError("Chọn ngân hàng và nhập số tài khoản (chữ số, tối đa 19 ký tự).");
    setBankError("");
    setBankSaving(true);
    try {
      const saved = await updateOutletSettings({ bank_bin: no ? bankBin : "", bank_account_no: no, bank_account_name: bankName.trim() }, createIdempotencyKey());
      setSettings(saved);
      setBankBin(saved.bank_bin ?? "");
      setBankNo(saved.bank_account_no ?? "");
      setBankName(saved.bank_account_name ?? "");
      setToast({ message: no ? "Đã lưu tài khoản chuyển khoản." : "Đã tắt thanh toán chuyển khoản QR.", type: "success" });
    } catch (saveError) {
      setBankError(getErrorMessage(saveError));
    } finally {
      setBankSaving(false);
    }
  }

  async function choose(mode: QrSendMode) {
    if (!settings || saving || settings.qr_send_mode === mode) return;
    setSaving(mode);
    try {
      setSettings(await updateOutletSettings({ qr_send_mode: mode }, createIdempotencyKey()));
      setToast({ message: mode === "DIRECT" ? "Món QR sẽ vào bếp ngay." : "Món QR sẽ chờ phục vụ xác nhận.", type: "success" });
    } catch (saveError) {
      setToast({ message: getErrorMessage(saveError), type: "error" });
    } finally {
      setSaving(null);
    }
  }

  return (
    <AppShell>
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Quản trị · Cửa hàng</p>
            <h1>Cài đặt cửa hàng</h1>
            <p>Thay đổi có hiệu lực ngay cho lần gọi món tiếp theo và được ghi vào nhật ký.</p>
          </div>
        </div>
        {state === "loading" ? <StateCard kind="loading" title="Đang tải cài đặt" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải cài đặt" message={error} onRetry={() => void load()} /> : null}
        <div className="nova-cfg-grid">
        {state === "ready" && settings ? (
          <form className="nova-settings-card" aria-labelledby="nova-outlet-info-title" onSubmit={(event) => void saveInfo(event)} noValidate>
            <h2 id="nova-outlet-info-title">Thông tin nhà hàng</h2>
            <p className="nova-readonly-note">Tên và địa chỉ in trên hóa đơn.</p>
            <div className="nova-field">
              <label htmlFor="nova-outlet-name">Tên nhà hàng</label>
              <input id="nova-outlet-name" value={outletName} maxLength={255} disabled={infoSaving} onChange={(event) => setOutletName(event.target.value)} />
            </div>
            <div className="nova-field">
              <label htmlFor="nova-outlet-address">Địa chỉ</label>
              <input id="nova-outlet-address" value={outletAddress} maxLength={500} disabled={infoSaving} onChange={(event) => setOutletAddress(event.target.value)} />
            </div>
            {infoError ? <div className="nova-alert" role="alert">{infoError}</div> : null}
            <Button variant="primary" type="submit" accessibleLabel="Lưu thông tin nhà hàng" busy={infoSaving}>Lưu</Button>
          </form>
        ) : null}
        {state === "ready" && settings ? (
          <section className="nova-settings-card" aria-labelledby="nova-qr-mode-title">
            <h2 id="nova-qr-mode-title">Món khách gọi qua QR</h2>
            <div className="nova-settings-options" role="radiogroup" aria-labelledby="nova-qr-mode-title">
              {MODES.map((mode) => {
                const active = settings.qr_send_mode === mode.value;
                return (
                  <label key={mode.value} className={`nova-settings-option${active ? " nova-settings-option--active" : ""}`} data-testid={`qr-mode-${mode.value}`}>
                    <input type="radio" name="qr-send-mode" value={mode.value} checked={active} disabled={saving !== null} onChange={() => void choose(mode.value)} />
                    <span>
                      <strong>{mode.title}{saving === mode.value ? " · đang lưu…" : ""}</strong>
                      <p>{mode.description}</p>
                    </span>
                  </label>
                );
              })}
            </div>
          </section>
        ) : null}
        {state === "ready" && settings ? (
          <form className="nova-settings-card" aria-labelledby="nova-tax-title" onSubmit={(event) => void saveTax(event)} noValidate>
            <h2 id="nova-tax-title">Thuế VAT và phí phục vụ</h2>
            <p className="nova-readonly-note">Đặt 0 để tắt. Chỉ áp cho đơn chưa yêu cầu thanh toán; đơn đang chờ thanh toán và đơn đã thu giữ tỉ lệ cũ.</p>
            <div className="nova-field">
              <label htmlFor="nova-vat-rate">VAT (%)</label>
              <input id="nova-vat-rate" inputMode="decimal" value={vatText} disabled={taxSaving} onChange={(event) => setVatText(event.target.value)} />
            </div>
            <label className="nova-checkbox">
              <input type="checkbox" checked={includeVat} disabled={taxSaving} onChange={(event) => setIncludeVat(event.target.checked)} />
              <span>Giá trong thực đơn đã gồm VAT (VAT chỉ để hiển thị, không cộng thêm)</span>
            </label>
            <div className="nova-field">
              <label htmlFor="nova-service-rate">Phí phục vụ (%)</label>
              <input id="nova-service-rate" inputMode="decimal" value={serviceText} disabled={taxSaving} onChange={(event) => setServiceText(event.target.value)} />
            </div>
            {taxError ? <div className="nova-alert" role="alert">{taxError}</div> : null}
            <Button variant="primary" type="submit" accessibleLabel="Lưu thuế và phí phục vụ" busy={taxSaving}>Lưu</Button>
          </form>
        ) : null}
        {state === "ready" && settings ? (
          <form className="nova-settings-card" aria-labelledby="nova-bank-title" onSubmit={(event) => void saveBank(event)} noValidate>
            <h2 id="nova-bank-title">Tài khoản nhận chuyển khoản (VietQR)</h2>
            <p className="nova-readonly-note">Thu ngân hiện mã VietQR đúng số tiền cho khách quét. Để trống số tài khoản để tắt.</p>
            <div className="nova-field">
              <label htmlFor="nova-bank-bin">Ngân hàng</label>
              <select id="nova-bank-bin" value={bankBin} disabled={bankSaving} onChange={(event) => setBankBin(event.target.value)}>
                <option value="">Chọn ngân hàng</option>
                {BANKS.map(([bin, name]) => <option key={bin} value={bin}>{name}</option>)}
              </select>
            </div>
            <div className="nova-field">
              <label htmlFor="nova-bank-no">Số tài khoản</label>
              <input id="nova-bank-no" inputMode="numeric" value={bankNo} maxLength={19} disabled={bankSaving} onChange={(event) => setBankNo(event.target.value.replace(/\s/g, ""))} />
            </div>
            <div className="nova-field">
              <label htmlFor="nova-bank-name">Tên chủ tài khoản</label>
              <input id="nova-bank-name" value={bankName} maxLength={50} disabled={bankSaving} onChange={(event) => setBankName(event.target.value)} />
            </div>
            {bankError ? <div className="nova-alert" role="alert">{bankError}</div> : null}
            <Button variant="primary" type="submit" accessibleLabel="Lưu tài khoản chuyển khoản" busy={bankSaving}>Lưu</Button>
          </form>
        ) : null}
        </div>
      </main>
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
