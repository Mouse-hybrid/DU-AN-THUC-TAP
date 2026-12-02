"""table_area: decor; restaurant_table: rotated

Revision ID: 0023_layout_decor_rotation
Revises: 0022_menu_item_image_description
Create Date: 2026-12-02

Sơ đồ nhà hàng: vật trang trí trên mặt bằng của từng tầng/phòng (tường, cửa, cây, quầy bar),
lưu dạng JSON trong một cột (null = chưa có vật nào); bàn xoay dọc (`rotated`, mặc định false
nên bàn đang có giữ nguyên hướng ngang).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0023_layout_decor_rotation"
down_revision: Union[str, None] = "0022_menu_item_image_description"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("table_area") as batch:
        batch.add_column(sa.Column("decor", sa.Text(), nullable=True))
    with op.batch_alter_table("restaurant_table") as batch:
        batch.add_column(
            sa.Column("rotated", sa.Boolean(), nullable=False, server_default=sa.false())
        )


def downgrade() -> None:
    with op.batch_alter_table("restaurant_table") as batch:
        batch.drop_column("rotated")
    with op.batch_alter_table("table_area") as batch:
        batch.drop_column("decor")
