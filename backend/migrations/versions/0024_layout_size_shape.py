"""table_area: cols, rows; restaurant_table: shape

Revision ID: 0024_layout_size_shape
Revises: 0023_layout_decor_rotation
Create Date: 2026-12-02

Sơ đồ nhà hàng: mỗi tầng có cỡ mặt bằng riêng (số ô ngang/dọc, mặc định 20x12 như trước) và
bàn có kiểu dáng (`RECT` vuông/chữ nhật như trước, `ROUND` bàn tròn, `BOOTH` bàn sofa, `STOOL`
ghế quầy bar 1 chỗ). Khu có tên trong một tầng lưu cùng `decor` (kind ZONE), không cần cột mới.
"""

from __future__ import annotations

import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0024_layout_size_shape"
down_revision: Union[str, None] = "0023_layout_decor_rotation"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("table_area") as batch:
        batch.add_column(sa.Column("cols", sa.Integer(), nullable=False, server_default="20"))
        batch.add_column(sa.Column("rows", sa.Integer(), nullable=False, server_default="12"))
    with op.batch_alter_table("restaurant_table") as batch:
        batch.add_column(
            sa.Column("shape", sa.String(length=10), nullable=False, server_default="RECT")
        )


def downgrade() -> None:
    # Bản cũ không hiểu khu (ZONE) trong decor: bỏ đi để GET /areas không lỗi sau khi hạ cấp.
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, decor FROM table_area WHERE decor IS NOT NULL"))
    for area_id, decor in rows.fetchall():
        items = [item for item in json.loads(decor) if item.get("kind") != "ZONE"]
        for item in items:
            item.pop("label", None)
        bind.execute(
            sa.text("UPDATE table_area SET decor = :decor WHERE id = :id"),
            {"decor": json.dumps(items), "id": area_id},
        )
    with op.batch_alter_table("restaurant_table") as batch:
        batch.drop_column("shape")
    with op.batch_alter_table("table_area") as batch:
        batch.drop_column("rows")
        batch.drop_column("cols")
