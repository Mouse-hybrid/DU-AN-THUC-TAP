"""Thanh toán chuyển khoản VietQR: tài khoản ngân hàng của cửa hàng + phương thức BANK_TRANSFER

Revision ID: 0027_bank_transfer_vietqr
Revises: 0026_kitchen_queue_prep_snapshot
Create Date: 2026-12-04

Thu ngân hiện mã VietQR (đúng số tiền, nội dung là mã đơn) cho khách quét bằng app ngân hàng,
xem tiền về trên app ngân hàng rồi bấm xác nhận. Cửa hàng chưa nhập tài khoản thì không hiện mã.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0027_bank_transfer_vietqr"
down_revision: Union[str, None] = "0026_kitchen_queue_prep_snapshot"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("outlet") as batch:
        batch.add_column(sa.Column("bank_bin", sa.String(6), nullable=True))
        batch.add_column(sa.Column("bank_account_no", sa.String(19), nullable=True))
        batch.add_column(sa.Column("bank_account_name", sa.String(50), nullable=True))
    with op.batch_alter_table("payment") as batch:
        batch.drop_constraint("ck_payment_method", type_="check")
        batch.create_check_constraint(
            "ck_payment_method", "method IN ('CASH', 'CARD', 'VNPAY', 'BANK_TRANSFER')"
        )


def downgrade() -> None:
    with op.batch_alter_table("payment") as batch:
        batch.drop_constraint("ck_payment_method", type_="check")
        batch.create_check_constraint("ck_payment_method", "method IN ('CASH', 'CARD', 'VNPAY')")
    with op.batch_alter_table("outlet") as batch:
        batch.drop_column("bank_account_name")
        batch.drop_column("bank_account_no")
        batch.drop_column("bank_bin")
