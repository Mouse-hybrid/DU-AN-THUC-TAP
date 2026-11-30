"""order_version: device_id

Revision ID: 0019_order_version_device
Revises: 0018_pin_approval
Create Date: 2026-11-30

specs/005-ban-va-don FR-003: ghi máy tạo phiên bản đơn (header X-Device-Id). Cột cho phép null.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0019_order_version_device"
down_revision: Union[str, None] = "0018_pin_approval"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("order_version", sa.Column("device_id", sa.String(64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("order_version") as batch:
        batch.drop_column("device_id")
