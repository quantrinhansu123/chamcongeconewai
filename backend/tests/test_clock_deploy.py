from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
import pytest

from backend.runtime.app import create_app
from backend.runtime.errors import AppError
from backend.runtime.monitor import Monitor
from backend.runtime.postgres import PostgresStore
from backend.runtime.settings import Settings


def test_private_operations_and_version(tmp_path):
    settings = Settings(data_dir=tmp_path, admin_key="a"*32, kiosk_key="b"*32)
    with patch.dict("os.environ", CLOCK_REVISION="abcdef123456"), TestClient(create_app(settings, vision=Mock(dimensions=512, model_id="test", ready=True))) as c:
        anonymous = c.get("/api/session")
        assert anonymous.status_code == 401
        assert anonymous.headers["x-eco-revision"] == "abcdef123456"
        assert c.get("/api/operations").status_code == 401
        assert c.get("/api/operations", headers={"Authorization": "Bearer "+"b"*32}).status_code == 403


def test_monitor_limits_samples_and_drops_revoked_devices():
    m = Monitor()
    for n in range(1001):
        m.record("/api/identify/batch", 200, n, True)
    m.record("/api/session", 429, 5)
    m.pulse(1, True)
    m.pulse(2, True)
    m.stations[2] = (datetime.now(timezone.utc)-timedelta(seconds=180), True)
    snapshot = m.snapshot([{"id": i, "label": "Test"} for i in (1, 2)])
    assert snapshot["matches"] == snapshot["recognitions"] == 1001
    assert snapshot["p95"] == 950 and snapshot["busy"] == 1
    assert [s["online"] for s in snapshot["stations"]] == [True, False]
    assert m.snapshot([])["stations"] == []


def test_clock_sql_uses_one_statement_and_propagates_rpc_error():
    with patch("backend.runtime.postgres.ConnectionPool"):
        store = PostgresStore("unused")
    store._rows = Mock(return_value=[{"status": "confirmed", "replayed": True}])
    args = ("synthetic-request", "synthetic-key", "in", datetime.now(timezone.utc), "model", {})
    assert store.record_punch(*args)["replayed"]
    store._rows.assert_called_once()
    sql, values = store._rows.call_args.args
    assert "reserve_attendance_request" in sql and "complete_attendance_request" in sql
    assert args[1] not in sql and values[1] == args[1]
    store._rows.return_value = [{"error": {"code": "request_conflict", "message": "Conflict"}}]
    with pytest.raises(AppError) as err:
        store.record_punch(*args)
    assert err.value.code == "request_conflict" and err.value.status == 409


def test_clock_schedule_cache_invalidates_on_edit():
    with patch("backend.runtime.postgres.ConnectionPool"):
        store = PostgresStore("unused")
    store._call = Mock(side_effect=[
        [{"employee_id": "test", "effective_from": "2026-12-01", "settings": {"workday_end": "17:00"}}],
        [],
        [{"employee_id": "test", "effective_from": "2026-12-01", "settings": {"workday_end": "18:00"}}],
    ])
    for _ in range(2):
        assert store.schedule_for_display("test")[0]["workday_end"] == "17:00"
    store.save_schedule("test", {"effective_from": "2026-12-01", "workday_end": "18:00"})
    assert store.schedule_for_display("test")[0]["workday_end"] == "18:00"
    assert store._call.call_count == 3
