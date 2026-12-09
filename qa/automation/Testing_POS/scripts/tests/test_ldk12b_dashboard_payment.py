"""LDK-12B.3: Dashboard financial consistency.

Real local API + isolated SQLite.
VNPay provider communication is mocked.
"""

from decimal import Decimal
from uuid import uuid4

from app.db.models import AuditLog, MenuItem, Payment

from tests.test_payments import (
    ctx,
    _billing_order,
    _pay,
    _list,
    _key,
)

from tests.test_vnpay import (
    vnp,
    _link,
    _ref,
    _return_params,
)


def money(value):
    return Decimal(str(value))


def dashboard(client, ctx):
    response = client.get(
        "/api/v1/dashboard?view=cashier",
        headers=ctx["cashier"],
    )

    assert response.status_code == 200
    assert response.json()["view"] == "cashier"

    return response.json()["cashier"]


def check_money(data, **expected):
    for field, value in expected.items():
        assert money(data[field]) == money(value), (
            field, data[field], value
        )


def test_dashboard_partial_payment_replay_refund(
    client, seed, ctx, db_session_factory
):
    order_id = _billing_order(client, seed, ctx)

    baseline = dashboard(client, ctx)

    check_money(
        baseline,
        outstanding_total=200000,
        collected_today=0,
        refunded_today=0,
    )

    replay_key = str(uuid4())

    first = _pay(
        client, ctx, order_id,
        key=replay_key,
        method="CASH",
        amount="90000",
        cash_received="90000",
    )

    assert first.status_code == 201, first.text
    assert first.json()["order_status"] == "BILLING"

    partial = dashboard(client, ctx)

    assert partial["partially_paid"]["orders"] == 1

    check_money(partial["partially_paid"], amount=110000)

    check_money(
        partial,
        outstanding_total=110000,
        collected_today=90000,
        net_collected_today=90000,
        cash_expected=90000,
    )

    ledger = _list(client, ctx, order_id)

    check_money(
        ledger["summary"],
        paid=90000,
        remaining=110000,
    )

    replay = _pay(
        client, ctx, order_id,
        key=replay_key,
        method="CASH",
        amount="90000",
        cash_received="90000",
    )

    assert replay.status_code == 201
    assert replay.json() == first.json()

    with db_session_factory() as db:
        assert db.query(Payment).count() == 1

    check_money(
        dashboard(client, ctx),
        collected_today=90000,
        outstanding_total=110000,
    )

    final = _pay(
        client, ctx, order_id,
        method="CASH",
        amount="110000",
        cash_received="110000",
    )

    assert final.status_code == 201, final.text
    assert final.json()["order_status"] == "PAID"

    check_money(
        dashboard(client, ctx),
        collected_today=200000,
        outstanding_total=0,
        cash_expected=200000,
    )

    payment_id = first.json()["payment"]["id"]

    refund = client.post(
        f"/api/v1/payments/{payment_id}/refunds",
        json={
            "amount": "50000",
            "reason": "QA isolated refund test",
        },
        headers={**ctx["supervisor"], **_key()},
    )

    assert refund.status_code == 201, refund.text

    after = dashboard(client, ctx)

    check_money(
        after,
        collected_today=200000,
        refunded_today=50000,
        net_collected_today=150000,
        cash_expected=150000,
        outstanding_total=0,
    )

    with db_session_factory() as db:
        assert db.query(Payment).count() == 2

        assert db.query(AuditLog).filter_by(
            action="ORDER_PAID",
        ).count() == 1


def test_dashboard_discount_updates_without_payment(
    client, seed, ctx, db_session_factory
):
    # Set price on owned local fixture only.
    with db_session_factory() as db:
        item = db.get(MenuItem, seed["menu_item_id"])
        item.price = Decimal("315000")
        db.commit()

    order_id = _billing_order(
        client, seed, ctx, quantity=1,
    )

    check_money(
        dashboard(client, ctx),
        outstanding_total=315000,
        collected_today=0,
    )

    before = _list(client, ctx, order_id)

    assert before["payments"] == []

    reward = client.post(
        "/api/v1/rewards",
        json={
            "name": "QA 10 percent",
            "reward_type": "PERCENT",
            "value": "10",
        },
        headers={**ctx["supervisor"], **_key()},
    )

    assert reward.status_code == 201, reward.text

    applied = client.post(
        f"/api/v1/orders/{order_id}/rewards",
        json={"reward_id": reward.json()["id"]},
        headers={**ctx["cashier"], **_key()},
    )

    assert applied.status_code == 201, applied.text

    after = dashboard(client, ctx)

    check_money(
        after,
        outstanding_total=283500,
        collected_today=0,
        cash_expected=0,
    )

    ledger = _list(client, ctx, order_id)

    assert ledger["payments"] == []

    check_money(
        ledger["summary"],
        total=283500,
        remaining=283500,
    )

    reward_id = applied.json()["applied_reward"]["id"]

    removed = client.delete(
        f"/api/v1/orders/{order_id}/rewards/{reward_id}",
        headers={**ctx["cashier"], **_key()},
    )

    assert removed.status_code in (200, 204), removed.text

    check_money(
        dashboard(client, ctx),
        outstanding_total=315000,
        collected_today=0,
        cash_expected=0,
    )

    with db_session_factory() as db:
        assert db.query(Payment).count() == 0


def test_dashboard_vnpay_pending_failed_not_collected(
    client, seed, ctx, vnp, db_session_factory
):
    order_id = _billing_order(client, seed, ctx)

    payment = _link(client, ctx, order_id)["payment"]

    assert payment["status"] == "PENDING"

    pending = dashboard(client, ctx)

    assert pending["pending"]["orders"] == 1

    check_money(pending["pending"], amount=200000)

    check_money(
        pending,
        outstanding_total=200000,
        collected_today=0,
        net_collected_today=0,
        cash_expected=0,
    )

    # Mock provider explicitly returns FAILED.
    vnp["state"][_ref(payment["id"])] = (
        "00", "02", 200000
    )

    response = client.get(
        "/api/v1/payments/vnpay/return",
        params=_return_params(
            payment["id"],
            200000,
            response_code="24",
            txn_status="02",
        ),
    )

    assert response.status_code == 200

    ledger = _list(client, ctx, order_id)

    assert ledger["payments"][0]["status"] == "FAILED"

    failed = dashboard(client, ctx)

    assert failed["pending"]["orders"] == 0
    assert failed["unpaid"]["orders"] == 1

    check_money(
        failed,
        outstanding_total=200000,
        collected_today=0,
        net_collected_today=0,
        cash_expected=0,
    )

    assert any(
        p["payment_id"] == payment["id"]
        and p["status"] == "FAILED"
        for p in failed["failed_recent"]
    )

    assert len(vnp["calls"]) >= 1

    with db_session_factory() as db:
        assert db.query(Payment).count() == 1