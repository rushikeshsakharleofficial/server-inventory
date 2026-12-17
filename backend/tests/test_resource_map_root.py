"""Cloud maps must still get IP nodes hung off the server."""
from app import models
from app.routers import resource_map as rm


def test_cloud_map_gets_root_first(monkeypatch):
    asg = rm._node("asg-a", "autoscaling_group", "compute", "a", {})
    monkeypatch.setattr(rm, "_aws_server_map", lambda s, c: {"nodes": [asg], "edges": []})
    server = models.Server(id=7, name="s", provider="aws", public_ip="1.2.3.4")
    out = rm._build_map("server", server, "aws", {})
    assert out["nodes"][0]["id"] == "server-7"
    assert any(e.get("from", e.get("source")) == "server-7" for e in out["edges"])


def test_refresh_bypasses_cache_and_invalidate_clears(monkeypatch):
    rm._cache.clear()
    calls = []

    def fake_payload(db, server):
        calls.append(1)
        return {"nodes": [{"id": "x"}], "edges": []}

    class Q:
        def filter(self, *a): return self
        def first(self): return models.Server(id=3, name="s", provider="aws")

    class DB:
        def query(self, *a): return Q()

    monkeypatch.setattr(rm, "server_map_payload", fake_payload)
    get = lambda **kw: rm.server_resource_map(3, DB(), None, **kw)
    get(); get()
    assert len(calls) == 1
    get(refresh=True)
    assert len(calls) == 2
    rm.invalidate_cache("server:3")
    get()
    assert len(calls) == 3
    rm.invalidate_cache()
    assert not rm._cache
