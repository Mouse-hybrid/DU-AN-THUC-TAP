"""menu_item: image_url, description

Revision ID: 0021_menu_item_image_description
Revises: 0020_order_item_priority
Create Date: 2026-12-02

Backlog R10: ảnh và mô tả món cho màn thực đơn (FE màn 41, 42, 103). Cột cho phép null nên
món đang có không đổi.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0021_menu_item_image_description"
down_revision: Union[str, None] = "0020_order_item_priority"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("menu_item") as batch:
        batch.add_column(sa.Column("image_url", sa.String(500), nullable=True))
        batch.add_column(sa.Column("description", sa.String(1000), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("menu_item") as batch:
        batch.drop_column("description")
        batch.drop_column("image_url")
