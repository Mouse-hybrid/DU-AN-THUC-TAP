"""LDK-03A: exact-second SLA threshold regression.

Local unit tests only:
- No real server clock changes.
- No staging HTTP requests.
- No PostgreSQL database.
- Baseline thresholds 8/12/15 minutes.
- ETA-specific policy remains outside this test.
"""

from datetime import datetime, timedelta, timezone

import pytest

from app.api.v1.kitchen import compute_sla


CASES = [
    (479, "NORMAL"),
    (480, "WARNING"),
    (481, "WARNING"),

    (719, "WARNING"),
    (720, "DELAYED"),
    (721, "DELAYED"),

    (899, "DELAYED"),
    (900, "CRITICAL"),
    (901, "CRITICAL"),
]


@pytest.mark.parametrize(
    "queue_status",
    ["QUEUED", "IN_PROGRESS"],
)
@pytest.mark.parametrize(
    "seconds,expected",
    CASES,
    ids=[
        "warning-before-1s",
        "warning-exact",
        "warning-after-1s",

        "delayed-before-1s",
        "delayed-exact",
        "delayed-after-1s",

        "critical-before-1s",
        "critical-exact",
        "critical-after-1s",
    ],
)
def test_sla_exact_second_boundaries(
    queue_status,
    seconds,
    expected,
):
    now = datetime(
        2026, 12, 9, 12, 0,
        tzinfo=timezone.utc,
    )

    anchor = now - timedelta(seconds=seconds)

    if queue_status == "QUEUED":
        elapsed, status = compute_sla(
            queue_status,
            None,
            now,
            queued_at=anchor,
        )
    else:
        # Queue time predates cooking time by ten minutes.
        # IN_PROGRESS must use started_at, not queued_at.
        elapsed, status = compute_sla(
            queue_status,
            anchor,
            now,
            queued_at=anchor - timedelta(minutes=10),
        )

    assert status == expected, (
        queue_status,
        seconds,
        elapsed,
        status,
        expected,
    )

    # SLA status uses unrounded elapsed time.
    # Returned elapsed_minutes is rounded to one decimal.
    assert elapsed == round(seconds / 60, 1)


@pytest.mark.parametrize(
    "queue_status",
    ["DONE", "CANCELLED"],
)
def test_inactive_ticket_stops_sla(queue_status):
    now = datetime(
        2026, 12, 9, 12, 0,
        tzinfo=timezone.utc,
    )

    started = now - timedelta(minutes=30)
    queued = now - timedelta(minutes=40)

    for offset in [0, 1, 300, 3600]:
        later = now + timedelta(seconds=offset)

        elapsed, status = compute_sla(
            queue_status,
            started,
            later,
            queued_at=queued,
        )

        assert elapsed is None
        assert status == "NORMAL"
