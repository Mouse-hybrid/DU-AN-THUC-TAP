import type { CSSProperties } from "react";

export function TableFigure({ seats }: { seats: number }) {
  const perSide = Math.max(1, Math.min(4, Math.ceil(seats / 2)));
  const chairs = Array.from({ length: perSide }, (_, index) => <i key={index} />);
  return (
    <span className="nova-table-figure" style={{ "--per-side": perSide } as CSSProperties} aria-hidden="true">
      <span className="nova-table-chairs">{chairs}</span>
      <span className="nova-table-top" />
      <span className="nova-table-chairs">{chairs}</span>
    </span>
  );
}
