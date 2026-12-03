"""Gợi ý nấu trên KDS (app/core/kitchen.plan_cooking) và thứ tự hàng đợi theo thời gian chế biến."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from app.core.kitchen import CookTicket, plan_cooking
from tests.conftest import login
from tests.test_table_merge import _add_table, _key

T = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
STATION_A, STATION_B = uuid.uuid4(), uuid.uuid4()


def _ticket(order_id, menu_item_id, minutes, *, station=STATION_A, status="QUEUED", qty=1,
            queued_at=T, started_at=None, table_code="", course="MAIN"):
    return CookTicket(
        course=course,
        id=uuid.uuid4(),
        order_id=order_id,
        station_id=station,
        menu_item_id=menu_item_id,
        status=status,
        quantity=qty,
        prep_minutes=minutes,
        queued_at=queued_at,
        started_at=started_at,
        table_code=table_code,
    )


def _min(n):
    return timedelta(minutes=n)


def test_single_ticket_starts_now():
    t = _ticket(uuid.uuid4(), uuid.uuid4(), 10, qty=2)
    plan = plan_cooking([t])[t.id]
    assert plan.suggested_start_at == T
    assert (plan.batch_count, plan.batch_quantity) == (1, 2)


def test_same_order_same_station_slow_dish_first():
    order, kho, goi = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    a, b = _ticket(order, kho, 25), _ticket(order, goi, 3)
    plans = plan_cooking([a, b])
    assert plans[a.id].suggested_start_at == T
    assert plans[b.id].suggested_start_at == T + _min(22)


def test_starter_cooks_now_and_does_not_wait_for_main():
    """Gỏi/khai vị ra trước để phục vụ khách ngay, không bị lùi theo món kho 25'."""
    order, kho, goi = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    a, b = _ticket(order, kho, 25), _ticket(order, goi, 3, course="STARTER")
    plans = plan_cooking([a, b])
    assert plans[a.id].suggested_start_at == T
    assert plans[b.id].suggested_start_at == T


def test_starters_of_three_tables_batch_now():
    goi = uuid.uuid4()
    tickets = []
    for code, main_minutes in (("B5", 25), ("B6", 6), ("B7", 25)):
        order = uuid.uuid4()
        tickets += [
            _ticket(order, uuid.uuid4(), main_minutes, table_code=code),
            _ticket(order, goi, 3, course="STARTER", table_code=code),
        ]
    plans = plan_cooking(tickets)
    goi_plans = [plans[t.id] for t in tickets if t.menu_item_id == goi]
    assert {p.suggested_start_at for p in goi_plans} == {T}
    assert {(p.batch_count, p.batch_tables) for p in goi_plans} == {(3, ("B5", "B6", "B7"))}


def test_dessert_starts_after_mains_of_any_station():
    order = uuid.uuid4()
    kho = _ticket(order, uuid.uuid4(), 25)
    cake = _ticket(order, uuid.uuid4(), 3, station=STATION_B, course="DESSERT")
    lone = _ticket(uuid.uuid4(), uuid.uuid4(), 3, station=STATION_B, course="DESSERT")
    plans = plan_cooking([kho, cake, lone])
    assert plans[cake.id].suggested_start_at == T + _min(25)
    assert plans[lone.id].suggested_start_at == T  # đơn chỉ có tráng miệng: làm ngay


def test_other_station_does_not_delay():
    order = uuid.uuid4()
    a = _ticket(order, uuid.uuid4(), 25)
    b = _ticket(order, uuid.uuid4(), 3, station=STATION_B)
    plans = plan_cooking([a, b])
    assert plans[a.id].suggested_start_at == plans[b.id].suggested_start_at == T


def test_in_progress_counts_but_is_not_returned():
    order = uuid.uuid4()
    kho = _ticket(order, uuid.uuid4(), 25, status="IN_PROGRESS", started_at=T - _min(20))
    goi = _ticket(order, uuid.uuid4(), 3)
    plans = plan_cooking([kho, goi])
    assert kho.id not in plans
    assert plans[goi.id].suggested_start_at == T + _min(2)


def test_batch_same_dish_across_orders():
    goi = uuid.uuid4()
    tickets = [
        _ticket(uuid.uuid4(), goi, 3, qty=q, queued_at=T + _min(i))
        for i, q in enumerate((1, 2, 1))
    ]
    plans = plan_cooking(tickets)
    for t in tickets:
        assert plans[t.id].suggested_start_at == T
        assert (plans[t.id].batch_count, plans[t.id].batch_quantity) == (3, 4)


def test_orders_sorted_by_latest_start_across_orders():
    goi, kho = uuid.uuid4(), uuid.uuid4()
    order_a, order_b = uuid.uuid4(), uuid.uuid4()
    a_kho, a_goi = _ticket(order_a, kho, 25), _ticket(order_a, goi, 3)
    b_goi = _ticket(order_b, goi, 3, queued_at=T + _min(5))
    plans = plan_cooking([a_kho, a_goi, b_goi])
    # Gỏi đơn B (vào sau) cần nấu trước gỏi đơn A vì đơn A còn chờ món kho 25'.
    ranked = sorted([a_kho, a_goi, b_goi], key=lambda t: plans[t.id].suggested_start_at)
    assert ranked == [a_kho, b_goi, a_goi]
    assert plans[b_goi.id].suggested_start_at == T + _min(5)
    assert plans[a_goi.id].suggested_start_at == T + _min(22)
    assert plans[a_goi.id].batch_count == plans[b_goi.id].batch_count == 1  # ngoài cửa sổ gom


def test_batch_window_splits_late_ticket():
    goi = uuid.uuid4()
    tickets = [
        _ticket(uuid.uuid4(), goi, 3, queued_at=T + _min(i), table_code=f"B{i}")
        for i in (0, 1, 2, 10)
    ]
    plans = plan_cooking(tickets)
    for t in tickets[:3]:
        assert plans[t.id].batch_count == 3
        assert plans[t.id].batch_tables == ("B0", "B1", "B2")
        assert plans[t.id].suggested_start_at == T
    assert plans[tickets[3].id].batch_count == 1
    assert plans[tickets[3].id].suggested_start_at == T + _min(10)
    assert plans[tickets[3].id].batch_tables == ("B10",)


def test_empty():
    assert plan_cooking([]) == {}


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------


def _create_item(client, seed, name, minutes):
    sup = login(client, "supervisor_test")
    resp = client.post(
        "/api/v1/menu",
        json={
            "name": name,
            "price": "10000",
            "station_id": str(seed["station_id"]),
            "prep_minutes": minutes,
        },
        headers={**sup, **_key()},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _send_order(client, table_id, items, priority="NORMAL"):
    waiter = login(client, "waiter_test")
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
                {"menu_item_id": str(i), "quantity": 1, "priority": priority} for i in items
            ]
        },
        headers={**waiter, **_key()},
    )
    assert resp.status_code == 201, resp.text
    sent = client.post(f"/api/v1/orders/{order_id}/send-to-kitchen", headers={**waiter, **_key()})
    assert sent.status_code == 200, sent.text
    return order_id


def _queue(client, **params):
    resp = client.get(
        "/api/v1/kitchen/queue", params=params, headers=login(client, "kitchen_test")
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _queue_query_count(client, db_session_factory):
    """Số câu SQL của 1 lần GET /kitchen/queue (không tính bước đăng nhập)."""
    from sqlalchemy import event

    headers = login(client, "kitchen_test")
    engine = db_session_factory.kw["bind"]
    statements: list[str] = []

    def count(conn, cursor, statement, *args):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        resp = client.get("/api/v1/kitchen/queue", headers=headers)
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert resp.status_code == 200, resp.text
    return len(resp.json()), len(statements)


def test_queue_query_count_does_not_grow_with_tickets(client, seed, db_session_factory):
    # Tải 200 người 03/12: hàng đợi bếp p95 19 giây vì mỗi phiếu nạp topping bằng 1 câu SQL riêng.
    item = _create_item(client, seed, "Pho 5p", 5)
    for i in range(2):
        _send_order(client, _add_table(db_session_factory, seed["outlet_id"], f"N{i}"), [item])
    few_rows, few_sql = _queue_query_count(client, db_session_factory)
    for i in range(2, 8):
        _send_order(client, _add_table(db_session_factory, seed["outlet_id"], f"N{i}"), [item])
    many_rows, many_sql = _queue_query_count(client, db_session_factory)
    assert many_rows == few_rows + 6
    assert many_sql == few_sql


def _parse(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def test_queue_orders_slow_dish_first_with_suggested_start(client, seed):
    goi = _create_item(client, seed, "Goi 3p", 3)
    kho = _create_item(client, seed, "Kho 25p", 25)
    # Gọi gỏi trước, kho sau: kho vẫn phải đứng trước vì cần nấu sớm hơn.
    _send_order(client, seed["table_id"], [goi, kho])
    queue = _queue(client)
    assert [r["menu_item_name"] for r in queue] == ["Kho 25p", "Goi 3p"]
    assert [r["prep_minutes"] for r in queue] == [25, 3]
    gap = _parse(queue[1]["suggested_start_at"]) - _parse(queue[0]["suggested_start_at"])
    assert abs(gap - _min(22)) <= _min(1)


def test_queue_starter_course_is_not_delayed(client, seed):
    kho = _create_item(client, seed, "Kho 25p", 25)
    resp = client.post(
        "/api/v1/menu",
        json={
            "name": "Goi khai vi",
            "price": "10000",
            "station_id": str(seed["station_id"]),
            "prep_minutes": 3,
            "course": "STARTER",
        },
        headers={**login(client, "supervisor_test"), **_key()},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["course"] == "STARTER"
    _send_order(client, seed["table_id"], [kho, resp.json()["id"]])
    by_name = {r["menu_item_name"]: r for r in _queue(client)}
    goi, kho_row = by_name["Goi khai vi"], by_name["Kho 25p"]
    assert abs(_parse(goi["suggested_start_at"]) - _parse(kho_row["suggested_start_at"])) <= _min(1)


def test_menu_course_rejects_null_and_unknown(client, seed):
    sup = login(client, "supervisor_test")
    item = seed["menu_item_id"]
    for bad in (None, "SIDE"):
        resp = client.patch(f"/api/v1/menu/{item}", json={"course": bad}, headers={**sup, **_key()})
        assert resp.status_code == 422, (bad, resp.text)


def test_prep_snapshot_survives_menu_edit_and_eta(client, seed):
    """Sửa định mức món sau khi gửi bếp không đổi phiếu đã gửi; ETA = giờ bắt đầu + định mức."""
    kho = _create_item(client, seed, "Kho 25p", 25)
    order_id = _send_order(client, seed["table_id"], [kho])
    resp = client.patch(
        f"/api/v1/menu/{kho}",
        json={"prep_minutes": 40},
        headers={**login(client, "supervisor_test"), **_key()},
    )
    assert resp.status_code == 200, resp.text
    row = _queue(client)[0]
    assert row["prep_minutes"] == 25
    # Kho nấu ngay: ETA ≈ bây giờ + 25 phút (giờ gợi ý đã qua vài ms nên tính từ lúc gọi API).
    eta = _parse(row["eta_at"]) - datetime.now(timezone.utc)
    assert _min(24) <= eta <= _min(25)

    kitchen = login(client, "kitchen_test")
    resp = client.post(
        f"/api/v1/orders/{order_id}/items/{row['order_item_id']}/start-cooking",
        headers={**kitchen, **_key()},
    )
    assert resp.status_code == 200, resp.text
    cooking = _queue(client, status="IN_PROGRESS")[0]
    assert _parse(cooking["eta_at"]) - _parse(cooking["started_at"]) == _min(25)


def test_eta_waits_for_suggested_start(client, seed):
    """Món chính nhanh bị lùi: ETA = giờ gợi ý (tương lai) + định mức, trùng giờ xong món lâu."""
    goi = _create_item(client, seed, "Com 8p", 8)
    kho = _create_item(client, seed, "Kho 25p", 25)
    _send_order(client, seed["table_id"], [goi, kho])
    by_name = {r["menu_item_name"]: r for r in _queue(client)}
    fast, slow = by_name["Com 8p"], by_name["Kho 25p"]
    assert _parse(fast["eta_at"]) - _parse(fast["suggested_start_at"]) == _min(8)
    assert abs(_parse(fast["eta_at"]) - _parse(slow["eta_at"])) <= _min(1)


def test_queue_returns_menu_image(client, seed):
    url = "https://images.unsplash.com/photo-1?auto=format&fit=crop&w=480&q=70"
    resp = client.post(
        "/api/v1/menu",
        json={
            "name": "Mon co anh",
            "price": "10000",
            "station_id": str(seed["station_id"]),
            "prep_minutes": 5,
            "image_url": url,
        },
        headers={**login(client, "supervisor_test"), **_key()},
    )
    assert resp.status_code == 201, resp.text
    _send_order(client, seed["table_id"], [resp.json()["id"]])
    assert [r["image_url"] for r in _queue(client)] == [url]


def test_start_cooking_keeps_plan_for_queued_tab(client, seed):
    goi = _create_item(client, seed, "Goi 3p", 3)
    kho = _create_item(client, seed, "Kho 25p", 25)
    order_id = _send_order(client, seed["table_id"], [goi, kho])
    first = _queue(client)[0]
    assert first["menu_item_name"] == "Kho 25p"
    kitchen = login(client, "kitchen_test")
    resp = client.post(
        f"/api/v1/orders/{order_id}/items/{first['order_item_id']}/start-cooking",
        headers={**kitchen, **_key()},
    )
    assert resp.status_code == 200, resp.text
    queued = _queue(client, status="QUEUED")
    assert [r["menu_item_name"] for r in queued] == ["Goi 3p"]
    assert queued[0]["suggested_start_at"] is not None


def test_same_dish_two_tables_is_batched(client, seed, db_session_factory):
    t2 = _add_table(db_session_factory, seed["outlet_id"], "T2")
    _send_order(client, seed["table_id"], [seed["menu_item_id"]])
    _send_order(client, t2, [seed["menu_item_id"]])
    queue = _queue(client)
    assert [r["batch_count"] for r in queue] == [2, 2]
    assert [r["batch_quantity"] for r in queue] == [2, 2]


def test_rush_stays_on_top(client, seed, db_session_factory):
    kho = _create_item(client, seed, "Kho 25p", 25)
    goi = _create_item(client, seed, "Goi 3p", 3)
    t2 = _add_table(db_session_factory, seed["outlet_id"], "T2")
    _send_order(client, seed["table_id"], [kho])
    _send_order(client, t2, [goi], priority="RUSH")
    queue = _queue(client)
    assert [r["menu_item_name"] for r in queue] == ["Goi 3p", "Kho 25p"]
    assert queue[0]["priority"] == "RUSH"


def test_batched_entries_list_tables(client, seed, db_session_factory):
    t2 = _add_table(db_session_factory, seed["outlet_id"], "T2")
    _send_order(client, seed["table_id"], [seed["menu_item_id"]])
    _send_order(client, t2, [seed["menu_item_id"]])
    for row in _queue(client):
        assert row["batch_tables"] == ["T1", "T2"]


# ---------------------------------------------------------------------------
# Bổ sung: biên cửa sổ gom, tách trạm/món, VIP
# ---------------------------------------------------------------------------


def _batch_sizes(minutes, offsets):
    item = uuid.uuid4()
    ts = [_ticket(uuid.uuid4(), item, minutes, queued_at=T + _min(o)) for o in offsets]
    plans = plan_cooking(ts)
    return [plans[t.id].batch_count for t in ts]


def test_batch_window_is_max_2_prep_boundary():
    # prep 3: cửa sổ 3 phút, đúng 3 phút vẫn gom, 4 phút tách.
    assert _batch_sizes(3, (0, 3)) == [2, 2]
    assert _batch_sizes(3, (0, 4)) == [1, 1]
    # prep 1: cửa sổ tối thiểu 2 phút (không phải 1).
    assert _batch_sizes(1, (0, 2)) == [2, 2]
    assert _batch_sizes(1, (0, 3)) == [1, 1]
    # prep 25: cửa sổ 25 phút.
    assert _batch_sizes(25, (0, 25)) == [2, 2]
    assert _batch_sizes(25, (0, 26)) == [1, 1]


def test_batch_never_mixes_station_or_dish():
    item = uuid.uuid4()
    a = _ticket(uuid.uuid4(), item, 3)
    b = _ticket(uuid.uuid4(), item, 3, station=STATION_B)
    c = _ticket(uuid.uuid4(), uuid.uuid4(), 3)
    plans = plan_cooking([a, b, c])
    assert all(plans[t.id].batch_count == 1 for t in (a, b, c))


def test_batch_tables_ignore_blank_and_dedupe():
    item = uuid.uuid4()
    ts = [
        _ticket(uuid.uuid4(), item, 3, table_code="B4"),
        _ticket(uuid.uuid4(), item, 3, table_code="B1"),
        _ticket(uuid.uuid4(), item, 3, table_code="B1"),
        _ticket(uuid.uuid4(), item, 3),
    ]
    assert plan_cooking(ts)[ts[0].id].batch_tables == ("B1", "B4")


def test_vip_above_normal_below_rush(client, seed, db_session_factory):
    kho = _create_item(client, seed, "Kho 25p", 25)
    goi = _create_item(client, seed, "Goi 3p", 3)
    xao = _create_item(client, seed, "Xao 8p", 8)
    t2 = _add_table(db_session_factory, seed["outlet_id"], "T2")
    t3 = _add_table(db_session_factory, seed["outlet_id"], "T3")
    _send_order(client, seed["table_id"], [kho])
    _send_order(client, t2, [goi], priority="VIP")
    _send_order(client, t3, [xao], priority="RUSH")
    queue = _queue(client)
    assert [r["priority"] for r in queue] == ["RUSH", "VIP", "NORMAL"]
