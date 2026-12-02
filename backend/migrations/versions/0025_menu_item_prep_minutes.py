"""menu_item: prep_minutes

Revision ID: 0025_menu_item_prep_minutes
Revises: 0024_layout_size_shape
Create Date: 2026-12-02

Thời gian chế biến (phút) của món để KDS gợi ý thứ tự nấu. Món đang có nhận 10.
`course`: thứ tự ra món (STARTER khai vị/đồ uống ra trước, MAIN món chính, DESSERT tráng
miệng ra sau món chính). Món đang có nhận MAIN.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0025_menu_item_prep_minutes"
down_revision: Union[str, None] = "0024_layout_size_shape"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("menu_item") as batch:
        batch.add_column(
            sa.Column("prep_minutes", sa.Integer(), nullable=False, server_default="10")
        )
        batch.add_column(
            sa.Column("course", sa.String(10), nullable=False, server_default="MAIN")
        )


def downgrade() -> None:
    with op.batch_alter_table("menu_item") as batch:
        batch.drop_column("course")
        batch.drop_column("prep_minutes")
