"""Snapshot sync uses committed server rows and never publishes late worker results."""
import threading
from types import SimpleNamespace

import pytest

from app import models
from app.routers import sync
from app.snapshots import SnapshotFetch, VmSnapshot, preserve_snapshot_inventory


def test_upsert_keeps_snapshots_while_replacing_provider_metadata(monkeypatch):
    old = {"source_credential_id": 7, "state": "ready", "items": [{"id": "saved"}]}
    row = models.Server(id=1, cloud_id="vm", name="old", provider="test", status="running", extra={"snapshot_inventory": old, "host": "old"})
    sync._upsert_one_server(None, {"cloud_id": "vm", "name": "new", "status": "running", "extra": {"host": "new"}}, {"vm": row}, set(), 7)
    assert row.name == "new" and row.extra == {"host": "new", "snapshot_inventory": old}


class DB:
    def __init__(self, rows):
        self.rows, self.commits = rows, 0

    def query(self, *a):
        return self

    def filter(self, *a):
        return self

    def order_by(self, *a):
        return self

    def populate_existing(self):
        return self

    def with_for_update(self):
        return self

    def all(self):
        return self.rows

    def commit(self):
        self.commits += 1


def test_snapshot_sync_saves_results_and_reports_partial_failures(monkeypatch):
    rows = [models.Server(id=i, cloud_id=str(i), provider="test", name="same", extra=preserve_snapshot_inventory({}, {}, 7)) for i in (1, 2)]
    db, warnings = DB(rows), []
    provider = SimpleNamespace(fetch_server_snapshots=lambda *a: {"1": SnapshotFetch(items=[VmSnapshot(id="s", name="s", kind="vm")]), "2": SnapshotFetch(state="error", error="Permission denied")})
    monkeypatch.setattr(sync, "get_provider", lambda *a: provider)
    sync._sync_server_snapshots(db, SimpleNamespace(id=7, provider="test", config={}), [{"cloud_id": "1"}, {"cloud_id": "2"}], threading.Event(), warnings)
    assert rows[0].extra["snapshot_inventory"]["items"][0]["id"] == "s"
    assert rows[1].extra["snapshot_inventory"]["state"] == "error"
    assert db.commits == 1 and warnings


def test_snapshot_timeout_preserves_server_and_ignores_late_results(monkeypatch):
    row = models.Server(id=1, cloud_id="1", provider="test", name="updated", extra=preserve_snapshot_inventory({}, {}, 7))
    stopped = threading.Event()

    def hung(servers, cancelled):
        cancelled.wait(2)
        stopped.set()
        return {"1": SnapshotFetch(items=[VmSnapshot(id="late", name="late", kind="vm")])}

    monkeypatch.setattr(sync, "get_provider", lambda *a: SimpleNamespace(fetch_server_snapshots=hung))
    monkeypatch.setattr(sync, "FETCH_TIMEOUT_S", 0.05)
    db, warnings = DB([row]), []
    sync._sync_server_snapshots(db, SimpleNamespace(id=7, provider="test", config={}), [{"cloud_id": "1"}], threading.Event(), warnings)
    assert stopped.wait(1)
    assert row.name == "updated" and row.extra["snapshot_inventory"]["state"] == "error"
    assert row.extra["snapshot_inventory"]["items"] == [] and warnings


def test_snapshot_sync_does_not_overwrite_other_credentials_result(monkeypatch):
    row = models.Server(id=1, cloud_id="1", extra=preserve_snapshot_inventory({}, {}, 8))
    monkeypatch.setattr(sync, "get_provider", lambda *a: SimpleNamespace(fetch_server_snapshots=lambda *a: {"1": SnapshotFetch()}))
    sync._sync_server_snapshots(DB([row]), SimpleNamespace(id=7, provider="test", config={}), [{"cloud_id": "1"}], threading.Event(), [])
    assert row.extra["snapshot_inventory"]["source_credential_id"] == 8
    assert row.extra["snapshot_inventory"]["state"] == "not_synced"


def test_metadata_batch_reloads_locked_rows_before_preserving_snapshot_cache(monkeypatch):
    def inventory(sid):
        return {"snapshot_inventory": {"source_credential_id": 7, "state": "ready", "items": [{"id": sid}]}}

    stale = models.Server(id=1, cloud_id="1", provider="test", name="old", status="running", extra=inventory("old"))
    current = models.Server(id=1, cloud_id="1", provider="test", name="old", status="running", extra=inventory("new"))
    existing = {"1": stale}
    monkeypatch.setattr(sync.manager, "broadcast", lambda *a: None)
    sync._upsert_servers_in_batches(DB([current]), SimpleNamespace(id=1), SimpleNamespace(id=7, provider="test"),
                                   [{"cloud_id": "1", "name": "updated", "status": "running", "extra": {"host": "new"}}], existing, threading.Event())
    assert existing["1"] is current
    assert current.name == "updated" and current.extra["snapshot_inventory"]["items"][0]["id"] == "new"


def test_stopped_snapshot_sync_does_not_start_worker(monkeypatch):
    stopped = threading.Event()
    stopped.set()
    with pytest.raises(RuntimeError, match="stopped"):
        sync._fetch_with_timeout(lambda event: pytest.fail("must not run"), stopped)


def test_provider_timeout_exception_is_not_retried_as_a_running_future(monkeypatch):
    import time

    def failed(event):
        raise TimeoutError("upstream request timed out")

    monkeypatch.setattr(sync, "FETCH_TIMEOUT_S", 0.3)
    started = time.monotonic()
    with pytest.raises(TimeoutError, match="upstream"):
        sync._fetch_with_timeout(failed, threading.Event())
    assert time.monotonic() - started < 0.2
