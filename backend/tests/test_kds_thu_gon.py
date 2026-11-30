"""KDS bản thu gọn (specs/006-kds-thu-gon): ưu tiên món, thu hồi món, màn điều phối."""

from __future__ import annotations

import json
import uuid

import pytest

from app.db.models import AuditLog, KitchenQueue
from tests.conftest import login
from tests.test_table_merge import _add_table, _key


@pytest.fixture()
def ctx(client, seed, db_session_factory):
    return {
        "waiter": login(client, "waiter_test"),
        "kitchen": login(client, "kitchen_test"),
        "cashier": login(client, "cashier_test"),
        "supervisor": login(client, "supervisor_test"),
        "t2": _add_table(db_session_factory, seed["outlet_id"], "T2"),
    }


def _order_with(client, seed, ctx, table_id, priorities, send=True):
    waiter = ctx["waiter"]
    session_id = client.post(
        f"/api/v1/tables/{table_id}/open-session",
        json={"guest_count": 2},
        headers={**waiter, **_key()},
    ).json()["id"]
    order_id = client.post(
        "/api/v1/orders", json={"table_session_id": session_id}, headers={**waiter, **_key()}
    ).json()["id"]
    resp = client.post(
        f"/api/v1/orders/{order_id}/items",
        json={
            "items": [
                {"menu_item_id": str(seed["menu_item_id"]), "quantity": 1, "priority": p}
                for p in priorities
            ]
        },
        headers={**waiter, **_key()},
    )
    assert resp.status_code == 201, resp.text
    if send:
        sent = client.post(
            f"/api/v1/orders/{order_id}/send-to-kitchen", headers={**waiter, **_key()}
        )
        assert sent.status_code == 200, sent.text
    return order_id


def _items(client, ctx, order_id):
    return client.get(f"/api/v1/orders/{order_id}", headers=ctx["cashier"]).json()["items"]


def _queue(client, ctx, **params):
    resp = client.get("/api/v1/kitchen/queue", params=params, headers=ctx["kitchen"])
    assert resp.status_code == 200, resp.text
    return resp.json()


def _step(client, ctx, order_id, item_id, action, role="kitchen", body=None):
    return client.post(
        f"/api/v1/orders/{order_id}/items/{item_id}/{action}",
        json=body,
        headers={**ctx[role], **_key()},
    )


# ---------------------------------------------------------------------------
# Ưu tiên
# ---------------------------------------------------------------------------


def test_queue_orders_by_priority_then_time(client, seed, ctx):
    first = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL", "ALLERGY"])
    second = _order_with(client, seed, ctx, ctx["t2"], ["VIP"])
    queue = _queue(client, ctx)
    assert [row["priority"] for row in queue] == ["VIP", "ALLERGY", "NORMAL"]
    assert queue[0]["order_id"] == second
    assert {row["order_id"] for row in queue[1:]} == {first}


def test_default_priority_normal(client, seed, ctx):
    order_id = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL"])
    assert _items(client, ctx, order_id)[0]["priority"] == "NORMAL"


def test_refire_sets_rush(client, seed, ctx):
    order_id = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL"])
    item_id = _items(client, ctx, order_id)[0]["id"]
    for action, role in (
        ("start-cooking", "kitchen"),
        ("mark-ready", "kitchen"),
        ("pickup", "waiter"),
        ("served", "waiter"),
    ):
        assert _step(client, ctx, order_id, item_id, action, role).status_code == 200
    _order_with(client, seed, ctx, ctx["t2"], ["VIP"])
    resp = _step(client, ctx, order_id, item_id, "refire", "supervisor")
    assert resp.status_code == 200, resp.text
    queue = _queue(client, ctx)
    assert queue[0]["order_item_id"] == item_id
    assert queue[0]["priority"] == "RUSH"


def test_change_priority(client, seed, ctx, db_session_factory):
    order_id = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL"])
    item_id = _items(client, ctx, order_id)[0]["id"]
    url = f"/api/v1/orders/{order_id}/items/{item_id}/priority"
    resp = client.patch(url, json={"priority": "VIP"}, headers={**ctx["waiter"], **_key()})
    assert resp.status_code == 200, resp.text
    assert _items(client, ctx, order_id)[0]["priority"] == "VIP"
    bad = client.patch(url, json={"priority": "URGENT"}, headers={**ctx["waiter"], **_key()})
    assert bad.status_code == 422
    denied = client.patch(url, json={"priority": "RUSH"}, headers={**ctx["kitchen"], **_key()})
    assert denied.status_code == 403
    session = db_session_factory()
    row = session.query(AuditLog).filter_by(action="ORDER_ITEM_PRIORITY_CHANGED").one()
    assert json.loads(row.payload)["priority"] == {"before": "NORMAL", "after": "VIP"}
    session.close()


def test_change_priority_on_served_item_409(client, seed, ctx):
    order_id = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL"])
    item_id = _items(client, ctx, order_id)[0]["id"]
    for action, role in (
        ("start-cooking", "kitchen"),
        ("mark-ready", "kitchen"),
        ("pickup", "waiter"),
        ("served", "waiter"),
    ):
        _step(client, ctx, order_id, item_id, action, role)
    resp = client.patch(
        f"/api/v1/orders/{order_id}/items/{item_id}/priority",
        json={"priority": "VIP"},
        headers={**ctx["waiter"], **_key()},
    )
    assert resp.status_code == 409


def test_qr_customer_cannot_set_vip(client, seed, ctx):
    client.post(
        f"/api/v1/tables/{seed['table_id']}/open-session",
        json={"guest_count": 2},
        headers={**ctx["waiter"], **_key()},
    )
    token = client.post(
        f"/api/v1/tables/{seed['table_id']}/qr-session", headers={**ctx["waiter"], **_key()}
    ).json()["token"]

    def submit(priority):
        return client.post(
            f"/api/v1/public/qr/{token}/orders",
            json={
                "items": [
                    {"menu_item_id": str(seed["menu_item_id"]), "quantity": 1, "priority": priority}
                ]
            },
            headers=_key(),
        )

    assert submit("VIP").status_code == 422
    assert submit("ALLERGY").status_code in (200, 201)


# ---------------------------------------------------------------------------
# Thu hồi
# ---------------------------------------------------------------------------


def test_recall_ready_item(client, seed, ctx, db_session_factory):
    order_id = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL"])
    item_id = _items(client, ctx, order_id)[0]["id"]
    _step(client, ctx, order_id, item_id, "start-cooking")
    _step(client, ctx, order_id, item_id, "mark-ready")
    session = db_session_factory()
    started = session.query(KitchenQueue).filter_by(order_item_id=uuid.UUID(item_id)).one()
    started_at = started.started_at
    session.close()

    resp = _step(client, ctx, order_id, item_id, "recall", body={"reason": "Bấm xong nhầm"})
    assert resp.status_code == 200, resp.text
    assert _items(client, ctx, order_id)[0]["status"] == "PREPARING"
    session = db_session_factory()
    ticket = session.query(KitchenQueue).filter_by(order_item_id=uuid.UUID(item_id)).one()
    assert ticket.status == "IN_PROGRESS"
    assert ticket.done_at is None
    assert ticket.started_at == started_at
    assert session.query(AuditLog).filter_by(action="ORDER_ITEM_RECALLED").count() == 1
    session.close()
    # Nấu xong lại được bình thường.
    assert _step(client, ctx, order_id, item_id, "mark-ready").status_code == 200


def test_recall_rules(client, seed, ctx):
    order_id = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL"])
    item_id = _items(client, ctx, order_id)[0]["id"]
    body = {"reason": "Bấm xong nhầm"}
    assert _step(client, ctx, order_id, item_id, "recall", body=body).status_code == 409
    _step(client, ctx, order_id, item_id, "start-cooking")
    _step(client, ctx, order_id, item_id, "mark-ready")
    assert _step(client, ctx, order_id, item_id, "recall", "waiter", body=body).status_code == 403
    assert _step(client, ctx, order_id, item_id, "recall", body={"reason": ""}).status_code == 422
    _step(client, ctx, order_id, item_id, "pickup", "waiter")
    assert _step(client, ctx, order_id, item_id, "recall", body=body).status_code == 409


# ---------------------------------------------------------------------------
# Điều phối
# ---------------------------------------------------------------------------


def test_expeditor_groups_by_table(client, seed, ctx):
    first = _order_with(client, seed, ctx, seed["table_id"], ["NORMAL", "NORMAL"])
    _order_with(client, seed, ctx, ctx["t2"], ["VIP"])
    items = _items(client, ctx, first)
    _step(client, ctx, first, items[0]["id"], "start-cooking")
    _step(client, ctx, first, items[0]["id"], "mark-ready")

    resp = client.get("/api/v1/kitchen/expeditor", headers=ctx["waiter"])
    assert resp.status_code == 200, resp.text
    tables = resp.json()
    assert [t["table_code"] for t in tables] == ["T2", "T1"]  # bàn có món VIP lên trước
    t1 = tables[1]
    assert (t1["ready_count"], t1["total"], t1["state"]) == (1, 2, "PARTIAL_READY")
    assert tables[0]["state"] == "IN_PROGRESS"
    assert tables[0]["top_priority"] == "VIP"

    _step(client, ctx, first, items[1]["id"], "start-cooking")
    _step(client, ctx, first, items[1]["id"], "mark-ready")
    t1 = next(
        t
        for t in client.get("/api/v1/kitchen/expeditor", headers=ctx["kitchen"]).json()
        if t["table_code"] == "T1"
    )
    assert t1["state"] == "ALL_READY"


def test_expeditor_permission(client, seed, ctx):
    assert client.get("/api/v1/kitchen/expeditor", headers=ctx["cashier"]).status_code == 403
    assert client.get("/api/v1/kitchen/expeditor", headers=ctx["kitchen"]).json() == []
