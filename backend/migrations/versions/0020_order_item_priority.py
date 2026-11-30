"""order_item: priority

Revision ID: 0020_order_item_priority
Revises: 0019_order_version_device
Create Date: 2026-11-30

specs/006-kds-thu-gon: mức ưu tiên món trên màn bếp. Mặc định NORMAL nên món đang có không đổi.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0020_order_item_priority"
down_revision: Union[str, None] = "0019_order_version_device"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("order_item") as batch:
        batch.add_column(
            sa.Column("priority", sa.String(10), nullable=False, server_default="NORMAL")
        )
        batch.create_check_constraint(
            "ck_order_item_priority", "priority IN ('NORMAL', 'VIP', 'ALLERGY', 'RUSH')"
        )


def downgrade() -> None:
    with op.batch_alter_table("order_item") as batch:
        batch.drop_constraint("ck_order_item_priority", type_="check")
        batch.drop_column("priority")
