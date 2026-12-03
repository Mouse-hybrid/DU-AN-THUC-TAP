"""Migration 0025: thêm/bỏ cột menu_item.prep_minutes (SQLite tạm, dùng batch)."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

_FILE = Path(__file__).resolve().parents[1] / "migrations/versions/0025_menu_item_prep_minutes.py"
_spec = importlib.util.spec_from_file_location("mig0025", _FILE)
mig = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mig)


def _cols(engine):
    return {c["name"]: c for c in sa.inspect(engine).get_columns("menu_item")}


def test_upgrade_downgrade_roundtrip():
    engine = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool)
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE menu_item (id INTEGER PRIMARY KEY, name TEXT)"))
        conn.execute(sa.text("INSERT INTO menu_item (id, name) VALUES (1, 'cu')"))
    for step, expect in ((mig.upgrade, True), (mig.downgrade, False)):
        with engine.begin() as conn:
            with Operations.context(MigrationContext.configure(conn)):
                step()
        assert ("prep_minutes" in _cols(engine)) is expect
        assert ("course" in _cols(engine)) is expect
        if expect:
            assert _cols(engine)["prep_minutes"]["nullable"] is False
            with engine.connect() as conn:
                row = conn.execute(sa.text("SELECT prep_minutes, course FROM menu_item")).one()
                assert tuple(row) == (10, "MAIN")
    with engine.connect() as conn:
        assert conn.execute(sa.text("SELECT name FROM menu_item")).scalar() == "cu"


_FILE26 = _FILE.with_name("0026_kitchen_queue_prep_snapshot.py")
_spec26 = importlib.util.spec_from_file_location("mig0026", _FILE26)
mig26 = importlib.util.module_from_spec(_spec26)
_spec26.loader.exec_module(mig26)


def test_0026_snapshot_column_roundtrip():
    engine = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool)
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE kitchen_queue (id INTEGER PRIMARY KEY)"))
        conn.execute(sa.text("INSERT INTO kitchen_queue (id) VALUES (1)"))
    for step, expect in ((mig26.upgrade, True), (mig26.downgrade, False)):
        with engine.begin() as conn:
            with Operations.context(MigrationContext.configure(conn)):
                step()
        cols = {c["name"] for c in sa.inspect(engine).get_columns("kitchen_queue")}
        assert ("prep_minutes" in cols) is expect
    assert mig26.down_revision == mig.revision


def test_revision_chain():
    assert mig.down_revision == "0024_layout_size_shape"
    assert mig.revision == "0025_menu_item_prep_minutes"
