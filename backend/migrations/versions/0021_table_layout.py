"""restaurant_table: vị trí trên mặt bằng + xóa mềm

Revision ID: 0021_table_layout
Revises: 0020_order_item_priority
Create Date: 2026-12-02

specs/008-layout-nha-hang: pos_x/pos_y (NULL = chưa xếp chỗ), is_active (false = đã xóa mềm).
Lưu ý: nhánh feat/r10-menu-tram-bep cũng dùng số 0021; nhánh vào main sau phải đổi số này
thành 0022 và trỏ down_revision vào migration kia.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0021_table_layout"
down_revision: Union[str, None] = "0020_order_item_priority"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("restaurant_table") as batch:
        batch.add_column(sa.Column("pos_x", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("pos_y", sa.Integer(), nullable=True))
        batch.add_column(
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true())
        )


def downgrade() -> None:
    with op.batch_alter_table("restaurant_table") as batch:
        batch.drop_column("is_active")
        batch.drop_column("pos_y")
        batch.drop_column("pos_x")
