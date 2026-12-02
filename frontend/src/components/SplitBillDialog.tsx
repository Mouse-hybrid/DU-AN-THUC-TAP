import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { OrderDetail } from "../api/orders";
import { FormDialog } from "./FormDialog";
import { formatVnd } from "../utils/format";

export type SplitLines = { order_item_id: string; quantity: number }[];

interface SplitBillDialogProps {
  order: OrderDetail;
  /** bills[k] = các món của bill thứ k+2 (bill 1 là phần còn lại ở hóa đơn hiện tại). */
  onSubmit: (bills: SplitLines[]) => Promise<string | null>;
  onCancel: () => void;
}

/** Món đã vào bếp chỉ tách được nguyên dòng; món mới/đã phục vụ tách được theo từng phần. */
function canSplitByQuantity(status: string): boolean {
  return status === "CREATED" || status === "SERVED";
}

/** Một phần kéo được: 1 phần của món tách được, hoặc cả dòng món đã vào bếp. */
interface Unit {
  key: string;
  itemId: string;
  name: string;
  quantity: number;
  price: number;
  whole: boolean;
}

interface Chip {
  key: string; // khóa của phần sẽ bị kéo đi (phần cuối của nhóm)
  name: string;
  count: number;
  total: number;
  whole: boolean;
}

const MAX_BILLS = 6;
const DRAG_THRESHOLD = 5;

function buildUnits(order: OrderDetail): Unit[] {
  return order.items
    .filter((item) => item.status !== "VOIDED")
    .flatMap((item): Unit[] => {
      const price = Number(item.unit_price);
      if (!canSplitByQuantity(item.status)) {
        return [{ key: `${item.id}#all`, itemId: item.id, name: item.menu_item_name, quantity: item.quantity, price, whole: true }];
      }
      return Array.from({ length: item.quantity }, (_, index) => ({
        key: `${item.id}#${index}`, itemId: item.id, name: item.menu_item_name, quantity: 1, price, whole: false,
      }));
    });
}

/** Gom phần theo bill thành danh sách món gửi API (bill 2..N). */
function billsToLines(units: Unit[], assign: Record<string, number>, count: number): SplitLines[] {
  return Array.from({ length: count - 1 }, (_, offset) => {
    const quantities = new Map<string, number>();
    for (const unit of units) {
      if ((assign[unit.key] ?? 0) === offset + 1) quantities.set(unit.itemId, (quantities.get(unit.itemId) ?? 0) + unit.quantity);
    }
    return [...quantities].map(([order_item_id, quantity]) => ({ order_item_id, quantity }));
  });
}

export function SplitBillDialog({ order, onSubmit, onCancel }: SplitBillDialogProps) {
  const [units] = useState(() => buildUnits(order));
  const [count, setCount] = useState<number | null>(null);
  const [assign, setAssign] = useState<Record<string, number>>({});
  const [drag, setDrag] = useState<{ key: string; label: string; x: number; y: number; over: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const press = useRef<{ key: string; label: string; pointerId: number; x: number; y: number; active: boolean } | null>(null);

  const billOf = (unit: Unit) => assign[unit.key] ?? 0;
  const maxBills = Math.min(MAX_BILLS, units.length);
  const bills = count ? Array.from({ length: count }, (_, index) => units.filter((unit) => billOf(unit) === index)) : [];
  const emptyBill = bills.findIndex((list) => list.length === 0);
  const valid = count !== null && emptyBill === -1;

  function chooseCount(next: number) {
    setError("");
    setCount(next);
    // Bill bị bỏ đi thì trả món về bill 1.
    setAssign((current) => Object.fromEntries(Object.entries(current).filter(([, bill]) => bill < next)));
  }

  function moveUnit(key: string, bill: number) {
    setError("");
    setAssign((current) => ({ ...current, [key]: bill }));
  }

  function chipsOf(list: Unit[]): Chip[] {
    const groups = new Map<string, Chip>();
    for (const unit of list) {
      const id = `${unit.itemId}|${unit.whole}`;
      const chip = groups.get(id);
      if (chip) {
        chip.count += unit.quantity;
        chip.total += unit.price * unit.quantity;
        chip.key = unit.key;
      } else {
        groups.set(id, { key: unit.key, name: unit.name, count: unit.quantity, total: unit.price * unit.quantity, whole: unit.whole });
      }
    }
    return [...groups.values()];
  }

  function billAt(x: number, y: number): number | null {
    const value = document.elementFromPoint(x, y)?.closest("[data-bill]")?.getAttribute("data-bill");
    return value == null ? null : Number(value);
  }

  function chipHandlers(chip: Chip, bill: number) {
    return {
      onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
        if (event.button !== 0 || busy) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = { key: chip.key, label: chip.name, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false };
      },
      onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
        const current = press.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (!current.active && Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG_THRESHOLD) return;
        current.active = true;
        setDrag({ key: current.key, label: current.label, x: event.clientX, y: event.clientY, over: billAt(event.clientX, event.clientY) });
      },
      onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
        const current = press.current;
        press.current = null;
        setDrag(null);
        if (!current || current.pointerId !== event.pointerId || !count) return;
        if (current.active) {
          const target = billAt(event.clientX, event.clientY);
          if (target != null && target !== bill) moveUnit(current.key, target);
        } else {
          moveUnit(current.key, (bill + 1) % count); // bấm (không kéo): sang bill kế tiếp
        }
      },
      onPointerCancel() {
        press.current = null;
        setDrag(null);
      },
    };
  }

  async function submit() {
    if (inFlight.current || !valid || !count) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const message = await onSubmit(billsToLines(units, assign, count));
      if (message) setError(message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <FormDialog
      title="Tách bill"
      titleId="nova-split-title"
      busy={busy}
      onCancel={onCancel}
      onSubmit={() => void submit()}
      submitLabel={count ? `Tách thành ${count} bill` : "Tách bill"}
      submitDisabled={!valid}
      error={error}
      wide
    >
      <div className="nova-split-count" role="radiogroup" aria-label="Số bill muốn tách">
        <span>Tách thành</span>
        {Array.from({ length: maxBills - 1 }, (_, index) => index + 2).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={count === value}
            className={count === value ? "nova-split-count--active" : ""}
            disabled={busy}
            onClick={() => chooseCount(value)}
          >
            {value} bill
          </button>
        ))}
      </div>

      {count === null ? (
        <p className="nova-split-hint">Chọn số bill, rồi kéo từng món vào bill tương ứng.</p>
      ) : (
        <>
          <p className="nova-split-hint">Kéo món sang bill khác, mỗi lần một phần. Bấm vào món để chuyển nhanh sang bill kế tiếp. Món đã vào bếp đi nguyên dòng.</p>
          <div className="nova-split-board" style={{ gridTemplateColumns: `repeat(${count}, minmax(180px, 1fr))` }}>
            {bills.map((list, bill) => {
              const total = list.reduce((sum, unit) => sum + unit.price * unit.quantity, 0);
              return (
                <section
                  key={bill}
                  data-bill={bill}
                  className={`nova-split-bill${drag?.over === bill ? " nova-split-bill--over" : ""}${list.length === 0 ? " nova-split-bill--empty" : ""}`}
                  aria-label={`Bill ${bill + 1}`}
                >
                  <header>
                    <strong>Bill {bill + 1}</strong>
                    <small>{bill === 0 ? "hóa đơn hiện tại" : "hóa đơn mới"}</small>
                  </header>
                  <div className="nova-split-chips">
                    {chipsOf(list).map((chip) => (
                      <button
                        key={chip.key}
                        type="button"
                        className={`nova-split-chip${chip.whole ? " nova-split-chip--whole" : ""}${drag?.key === chip.key ? " nova-split-chip--dragging" : ""}`}
                        style={{ touchAction: "none" }}
                        aria-label={`${chip.name} ×${chip.count}, đang ở bill ${bill + 1}. Bấm để chuyển một phần sang bill ${(bill + 1) % count + 1}`}
                        {...chipHandlers(chip, bill)}
                      >
                        <span>{chip.name}</span>
                        <b>×{chip.count}</b>
                        {chip.whole ? <small>đã vào bếp</small> : null}
                      </button>
                    ))}
                    {list.length === 0 ? <p>Thả món vào đây</p> : null}
                  </div>
                  <footer>{formatVnd(String(total))}</footer>
                </section>
              );
            })}
          </div>
        </>
      )}
      {drag ? <div className="nova-split-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">{drag.label}</div> : null}
    </FormDialog>
  );
}
