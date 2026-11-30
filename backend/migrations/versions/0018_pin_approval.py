"""staff: PIN và khóa sau nhiều lần sai; approval_grant: mã duyệt

Revision ID: 0018_pin_approval
Revises: 0017_e_invoice
Create Date: 2026-11-30

specs/004-duyet-pin. Cột mới trên staff có mặc định hoặc cho phép null; bảng approval_grant mới.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0018_pin_approval"
down_revision: Union[str, None] = "0017_e_invoice"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

GUID = sa.CHAR(36)
_ACTIONS = "'ORDER_ITEM_VOID', 'ORDER_ITEM_REFIRE', 'PAYMENT_REFUND', 'REWARD_OVERRIDE'"


def upgrade() -> None:
    with op.batch_alter_table("staff") as batch:
        batch.add_column(sa.Column("pin_hash", sa.String(255), nullable=True))
        batch.add_column(
            sa.Column("failed_login_count", sa.Integer(), nullable=False, server_default="0")
        )
        batch.add_column(sa.Column("login_locked_until", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(
            sa.Column("failed_pin_count", sa.Integer(), nullable=False, server_default="0")
        )
        batch.add_column(sa.Column("pin_locked_until", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "approval_grant",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("outlet_id", GUID, sa.ForeignKey("outlet.id"), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("action", sa.String(40), nullable=False),
        sa.Column("entity_id", GUID, nullable=False),
        sa.Column("requested_by", GUID, sa.ForeignKey("staff.id"), nullable=False),
        sa.Column("approved_by", GUID, sa.ForeignKey("staff.id"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("token_hash", name="uq_approval_grant_token_hash"),
        sa.CheckConstraint(f"action IN ({_ACTIONS})", name="ck_approval_grant_action"),
    )


def downgrade() -> None:
    op.drop_table("approval_grant")
    with op.batch_alter_table("staff") as batch:
        for column in (
            "pin_locked_until",
            "failed_pin_count",
            "login_locked_until",
            "failed_login_count",
            "pin_hash",
        ):
            batch.drop_column(column)
