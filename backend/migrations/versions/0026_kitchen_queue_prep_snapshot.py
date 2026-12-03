"""kitchen_queue: prep_minutes (snapshot định mức lúc gửi bếp)

Revision ID: 0026_kitchen_queue_prep_snapshot
Revises: 0025_menu_item_prep_minutes
Create Date: 2026-12-03

Phiếu bếp giữ số phút nấu của món tại lúc gửi bếp, để sửa định mức món sau đó không làm đổi
gợi ý/ETA của phiếu đã gửi. Phiếu cũ để NULL, API đọc định mức hiện tại của món thay thế.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0026_kitchen_queue_prep_snapshot"
down_revision: Union[str, None] = "0025_menu_item_prep_minutes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("kitchen_queue") as batch:
        batch.add_column(sa.Column("prep_minutes", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("kitchen_queue") as batch:
        batch.drop_column("prep_minutes")
