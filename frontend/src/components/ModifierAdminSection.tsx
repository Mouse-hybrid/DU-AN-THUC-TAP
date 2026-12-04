import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getErrorMessage } from "../api/client";
import {
  addModifierOption,
  createModifierGroup,
  listModifiers,
  updateModifierGroup,
  updateModifierOption,
  type ModifierGroup,
  type ModifierOption,
} from "../api/menu";
import { formatVnd } from "../utils/format";
import { createIdempotencyKey } from "../utils/idempotency";
import { Button } from "./Button";

/** "Lớn, 10000" / "Lớn 10.000" / "Trân châu" -> {name, price}; null nếu giá không hợp lệ. */
function parseOptionLine(line: string): { name: string; price_delta: string } | null {
  const [, matchedName, matchedPrice] = /^(.*?)[,\s]+([\d.]+)\s*đ?$/.exec(line.trim()) ?? [];
  const name = (matchedName ?? line).trim();
  const price = matchedPrice ? matchedPrice.replace(/\./g, "") : "0";
  if (!name || !/^\d+$/.test(price)) return null;
  return { name, price_delta: price };
}

type Kind = "one" | "many";

/** Nhóm size/topping của một món (quyền MENU_WRITE). Không xóa: tắt nhóm hoặc hết lựa chọn. */
export function ModifierAdminSection({ itemId }: { itemId: string }) {
  const [groups, setGroups] = useState<ModifierGroup[]>([]);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [groupName, setGroupName] = useState("");
  const [kind, setKind] = useState<Kind>("one");
  const [maxText, setMaxText] = useState("3");
  const [optionsText, setOptionsText] = useState("");
  const [newOption, setNewOption] = useState<Record<string, string>>({});
  const [priceEdit, setPriceEdit] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setGroups(await listModifiers(itemId, false));
      setLoadError("");
    } catch (error) {
      setLoadError(getErrorMessage(error));
    }
  }, [itemId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, action: () => Promise<unknown>, done: string): Promise<boolean> {
    if (busy) return false;
    setBusy(key);
    try {
      await action();
      await load();
      setMessage({ text: done, error: false });
      return true;
    } catch (error) {
      setMessage({ text: getErrorMessage(error), error: true });
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function submitGroup(event: FormEvent) {
    event.preventDefault();
    const name = groupName.trim();
    const lines = optionsText.split("\n").filter((line) => line.trim());
    const options = lines.map(parseOptionLine);
    const max = kind === "one" ? 1 : Number(maxText);
    if (!name) return setMessage({ text: "Nhập tên nhóm, ví dụ Size hoặc Topping.", error: true });
    if (options.length === 0) return setMessage({ text: "Nhập ít nhất 1 lựa chọn, mỗi dòng một lựa chọn.", error: true });
    if (options.some((option) => option === null)) return setMessage({ text: "Có dòng giá không hợp lệ. Mẫu: Lớn, 10000", error: true });
    if (kind === "many" && (!Number.isInteger(max) || max < 1 || max > 20)) return setMessage({ text: "Số lựa chọn tối đa từ 1 đến 20.", error: true });
    const created = await run(
      "group",
      () => createModifierGroup(itemId, {
        name,
        min_select: kind === "one" ? 1 : 0,
        max_select: max,
        sort_order: groups.length,
        options: options.map((option, index) => ({ ...option!, sort_order: index, is_available: true })),
      }, createIdempotencyKey()),
      `Đã thêm nhóm ${name}.`,
    );
    if (created) {
      setGroupName("");
      setOptionsText("");
    }
  }

  async function submitOption(group: ModifierGroup) {
    const parsed = parseOptionLine(newOption[group.id] ?? "");
    if (!parsed) return setMessage({ text: "Mẫu: Trân châu, 5000", error: true });
    if (await run(`add-${group.id}`, () => addModifierOption(group.id, { ...parsed, sort_order: group.options?.length ?? 0, is_available: true }, createIdempotencyKey()), `Đã thêm ${parsed.name}.`)) {
      setNewOption((current) => ({ ...current, [group.id]: "" }));
    }
  }

  async function savePrice(option: ModifierOption) {
    const price = (priceEdit?.text ?? "").trim().replace(/\./g, "");
    if (!/^\d+$/.test(price)) return setMessage({ text: "Giá thêm là số tiền, ví dụ 5000.", error: true });
    if (await run(option.id, () => updateModifierOption(option.id, { price_delta: price }, createIdempotencyKey()), `Đã đổi giá ${option.name}.`)) setPriceEdit(null);
  }

  return (
    <section className="nova-admin-section" aria-labelledby="nova-modifier-title">
      <h2 id="nova-modifier-title">Size và topping</h2>
      <p className="nova-item-side-note">Phục vụ chọn khi gọi món; giá thêm cộng vào giá món.</p>
      {loadError ? <div className="nova-alert" role="alert">{loadError} <button type="button" className="nova-link-button" onClick={() => void load()}>Thử lại</button></div> : null}
      {message ? <div className={message.error ? "nova-alert" : "nova-readonly-note"} role={message.error ? "alert" : "status"}>{message.text}</div> : null}

      {groups.map((group) => (
        <div key={group.id} className={`nova-modifier-admin-group${group.is_active ? "" : " nova-modifier-admin-group--off"}`}>
          <div className="nova-cfg-row">
            <span className="nova-cfg-title">
              <strong>{group.name}</strong>
              <span>{group.min_select >= 1 ? `Bắt buộc chọn ${group.max_select === 1 ? "1" : `${group.min_select}–${group.max_select}`}` : `Tùy chọn, tối đa ${group.max_select}`}{group.is_active ? "" : " · đã tắt"}</span>
            </span>
            <Button
              variant="secondary"
              type="button"
              accessibleLabel={`${group.is_active ? "Tắt" : "Bật"} nhóm ${group.name}`}
              busy={busy === group.id}
              disabled={busy !== null}
              onClick={() => void run(group.id, () => updateModifierGroup(group.id, { is_active: !group.is_active }, createIdempotencyKey()), group.is_active ? `Đã tắt nhóm ${group.name}.` : `Đã bật nhóm ${group.name}.`)}
            >
              {group.is_active ? "Tắt nhóm" : "Bật nhóm"}
            </Button>
          </div>
          <ul className="nova-admin-list">
            {(group.options ?? []).map((option) => (
              <li key={option.id} className="nova-cfg-row">
                <span className={option.is_available ? "" : "nova-text-muted"}>{option.name}{option.is_available ? "" : " (hết)"}</span>
                <span className="nova-cfg-actions">
                  {priceEdit?.id === option.id ? (
                    <>
                      <input aria-label={`Giá thêm cho ${option.name}`} inputMode="numeric" size={7} value={priceEdit.text} autoFocus onChange={(event) => setPriceEdit({ id: option.id, text: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void savePrice(option); } if (event.key === "Escape") setPriceEdit(null); }} />
                      <Button variant="primary" type="button" accessibleLabel={`Lưu giá ${option.name}`} busy={busy === option.id} onClick={() => void savePrice(option)}>Lưu</Button>
                    </>
                  ) : (
                    <button type="button" className="nova-link-button" aria-label={`Đổi giá ${option.name}`} disabled={busy !== null} onClick={() => setPriceEdit({ id: option.id, text: String(Number(option.price_delta)) })}>
                      +{formatVnd(option.price_delta)}
                    </button>
                  )}
                  <Button
                    variant="secondary"
                    type="button"
                    accessibleLabel={`${option.is_available ? "Báo hết" : "Bán lại"} ${option.name}`}
                    disabled={busy !== null}
                    onClick={() => void run(option.id, () => updateModifierOption(option.id, { is_available: !option.is_available }, createIdempotencyKey()), option.is_available ? `${option.name}: đã báo hết.` : `${option.name}: bán lại.`)}
                  >
                    {option.is_available ? "Hết" : "Bán lại"}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <div className="nova-cfg-row">
            <input aria-label={`Thêm lựa chọn cho ${group.name}`} placeholder="Tên, giá thêm (vd: Trân châu, 5000)" value={newOption[group.id] ?? ""} disabled={busy !== null} onChange={(event) => setNewOption((current) => ({ ...current, [group.id]: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void submitOption(group); } }} />
            <Button variant="secondary" type="button" accessibleLabel={`Thêm lựa chọn vào ${group.name}`} busy={busy === `add-${group.id}`} disabled={busy !== null} onClick={() => void submitOption(group)}>Thêm</Button>
          </div>
        </div>
      ))}

      <form className="nova-modifier-admin-form" onSubmit={(event) => void submitGroup(event)} noValidate>
        <h3>Thêm nhóm</h3>
        <div className="nova-field">
          <label htmlFor="nova-modifier-name">Tên nhóm</label>
          <input id="nova-modifier-name" value={groupName} maxLength={100} placeholder="Size, Topping, Độ ngọt…" disabled={busy !== null} onChange={(event) => setGroupName(event.target.value)} />
        </div>
        <div className="nova-field">
          <label htmlFor="nova-modifier-kind">Cách chọn</label>
          <select id="nova-modifier-kind" value={kind} disabled={busy !== null} onChange={(event) => setKind(event.target.value as Kind)}>
            <option value="one">Bắt buộc chọn 1 (như Size)</option>
            <option value="many">Tùy chọn, chọn nhiều (như Topping)</option>
          </select>
        </div>
        {kind === "many" ? (
          <div className="nova-field">
            <label htmlFor="nova-modifier-max">Chọn tối đa</label>
            <input id="nova-modifier-max" inputMode="numeric" value={maxText} disabled={busy !== null} onChange={(event) => setMaxText(event.target.value)} />
          </div>
        ) : null}
        <div className="nova-field">
          <label htmlFor="nova-modifier-options">Lựa chọn (mỗi dòng: tên, giá thêm)</label>
          <textarea id="nova-modifier-options" rows={4} value={optionsText} placeholder={"Nhỏ, 0\nVừa, 5000\nLớn, 10000"} disabled={busy !== null} onChange={(event) => setOptionsText(event.target.value)} />
        </div>
        <Button variant="primary" type="submit" accessibleLabel="Thêm nhóm size hoặc topping" busy={busy === "group"}>Thêm nhóm</Button>
      </form>
    </section>
  );
}
