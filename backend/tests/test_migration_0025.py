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


def test_revision_chain():
    assert mig.down_revision == "0024_layout_size_shape"
    assert mig.revision == "0025_menu_item_prep_minutes"
