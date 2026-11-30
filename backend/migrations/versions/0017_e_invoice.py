"""e_invoice: phiếu hóa đơn điện tử

Revision ID: 0017_e_invoice
Revises: 0016_vat_service_charge
Create Date: 2026-11-30

specs/003-vat-hoa-don US4. Một phiếu cho một đơn, giữ thông tin người mua và trạng thái gửi tới
nhà cung cấp. Bảng mới, không đụng dữ liệu đang có.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0017_e_invoice"
down_revision: Union[str, None] = "0016_vat_service_charge"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

GUID = sa.CHAR(36)

_STATUSES = "'REQUESTED', 'PENDING', 'RETRYING', 'ISSUED', 'FAILED'"


def upgrade() -> None:
    op.create_table(
        "e_invoice",
        sa.Column("id", GUID, primary_key=True),
        sa.Column("order_id", GUID, sa.ForeignKey("order.id"), nullable=False),
        sa.Column("outlet_id", GUID, sa.ForeignKey("outlet.id"), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="REQUESTED"),
        sa.Column("buyer_tax_code", sa.String(14), nullable=False),
        sa.Column("buyer_name", sa.String(255), nullable=False),
        sa.Column("buyer_address", sa.Text(), nullable=False),
        sa.Column("buyer_email", sa.String(255), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.String(500), nullable=True),
        sa.Column("provider", sa.String(30), nullable=True),
        sa.Column("provider_invoice_no", sa.String(50), nullable=True),
        sa.Column("provider_lookup_code", sa.String(100), nullable=True),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("order_id", name="uq_e_invoice_order"),
        sa.CheckConstraint(f"status IN ({_STATUSES})", name="ck_e_invoice_status"),
    )
    op.create_index("ix_e_invoice_next_attempt_at", "e_invoice", ["next_attempt_at"])


def downgrade() -> None:
    op.drop_index("ix_e_invoice_next_attempt_at", table_name="e_invoice")
    op.drop_table("e_invoice")
