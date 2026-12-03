export interface MeterRow {
  key: string;
  label: string;
  /** Độ dài thanh; mọi dòng cùng một gốc, dài theo giá trị lớn nhất. */
  value: number;
  valueText: string;
  detail?: string | undefined;
  /** Phần của `value` bị trễ: đoạn danger ở đầu thanh, kèm chữ `accentText`. */
  accent?: number | undefined;
  accentText?: string | undefined;
}

/** Danh sách dòng: tên, thanh ngang, con số. */
export function MeterList({ rows, empty }: { rows: MeterRow[]; empty: string }) {
  if (rows.length === 0) return <p className="nova-dash-empty">{empty}</p>;
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="nova-dash-meters">
      {rows.map((row) => (
        <li key={row.key} className="nova-dash-meter">
          <div className="nova-dash-meter-head">
            <strong>{row.label}</strong>
            <span>{row.valueText}</span>
          </div>
          <div className="nova-dash-track" aria-hidden="true">
            <span className="nova-dash-fill" style={{ width: `${(row.value / max) * 100}%` }}>
              {row.accent && row.value > 0 ? <i style={{ width: `${Math.min((row.accent / row.value) * 100, 100)}%` }} /> : null}
            </span>
          </div>
          {row.detail || row.accentText ? (
            <small className="nova-dash-meter-detail">
              {row.detail}
              {row.detail && row.accentText ? " · " : ""}
              {row.accentText ? <b>{row.accentText}</b> : null}
            </small>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
