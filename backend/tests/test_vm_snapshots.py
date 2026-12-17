"""VM snapshots are scoped by provider identity and never lost on a failed sync."""
import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
import requests

from app.providers import get_provider
from app.snapshots import SnapshotFetch, VmSnapshot, merge_snapshot_inventory, preserve_snapshot_inventory


NOW = datetime(2026, 12, 15, tzinfo=timezone.utc)


def server(cloud_id="vm-1", **kw):
    return {"cloud_id": cloud_id, "name": "same-name", "extra": {}, **kw}


def snapshot(sid="snap-1", **kw):
    return VmSnapshot(id=sid, name=sid, kind="vm", status="ready", **kw)


def previous(credential_id=7):
    return merge_snapshot_inventory(None, SnapshotFetch(items=[snapshot()]), credential_id, NOW)


def test_failed_fetch_preserves_only_same_credentials_inventory():
    failed = SnapshotFetch(state="error", error="Permission denied")
    stale = merge_snapshot_inventory(previous(), failed, 7, NOW)
    assert stale["state"] == "error" and stale["items"][0]["id"] == "snap-1"
    assert stale["last_synced"] == previous()["last_synced"]
    assert merge_snapshot_inventory(previous(), failed, 8, NOW)["items"] == []


def test_success_replaces_and_empty_success_clears_inventory():
    fetched = SnapshotFetch(items=[snapshot("new"), snapshot("new")])
    assert [s["id"] for s in merge_snapshot_inventory(previous(), fetched, 7, NOW)["items"]] == ["new"]
    cleared = merge_snapshot_inventory(previous(), SnapshotFetch(), 7, NOW)
    assert cleared["items"] == [] and cleared["state"] == "ready" and cleared["error"] is None


def test_older_concurrent_result_cannot_replace_newer_inventory():
    current = previous()
    older = NOW - timedelta(minutes=1)
    assert merge_snapshot_inventory(current, SnapshotFetch(), 7, older) == current
    assert merge_snapshot_inventory(current, SnapshotFetch(state="error", error="late failure"), 7, older) == current


def test_server_metadata_replacement_preserves_reserved_inventory_only_for_same_credential():
    old = {"snapshot_inventory": previous(), "host": "old"}
    extra = preserve_snapshot_inventory({"host": "new"}, old, 7)
    assert extra == {"host": "new", "snapshot_inventory": previous()}
    other = preserve_snapshot_inventory({}, old, 8)["snapshot_inventory"]
    assert other["state"] == "not_synced" and other["items"] == []
    assert old["host"] == "old"


class Response:
    def __init__(self, data, status=200):
        self.data, self.status_code = data, status

    def json(self):
        return self.data

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError("secret-token-must-not-leak", response=self)


def test_digitalocean_matches_droplet_id_and_paginates(monkeypatch):
    calls = []

    def get(url, **kw):
        calls.append(url)
        if "/volumes" in url:
            return Response({"volumes": []})
        if len(calls) == 1:
            return Response({"snapshots": [{"id": "s1", "resource_id": "1", "resource_type": "droplet", "name": "first", "created_at": "2026-12-14T01:00:00Z", "size_gigabytes": 2}],
                             "links": {"pages": {"next": "https://api.digitalocean.com/v2/snapshots?page=2"}}})
        return Response({"snapshots": [{"id": "s2", "resource_id": "2", "resource_type": "droplet"},
                                       {"id": "s3", "resource_id": "1", "resource_type": "volume"}]})

    monkeypatch.setattr(requests, "get", get)
    p = get_provider("digitalocean", {"api_token": "secret"})
    results = p.fetch_server_snapshots([server("1"), server("2")], threading.Event())
    assert len(calls) == 3
    assert [s.id for s in results["1"].items] == ["s1"]
    assert results["1"].items[0].size_gb == 2
    assert [s.id for s in results["2"].items] == ["s2"]


def test_digitalocean_volume_snapshots_use_volume_attachment_ids(monkeypatch):
    def get(url, **kw):
        if "/snapshots" in url:
            return Response({"snapshots": [{"id": "disk-snap", "resource_id": "vol-1", "resource_type": "volume", "name": "data", "size_gigabytes": 3},
                                           {"id": "unattached", "resource_id": "vol-2", "resource_type": "volume"}]})
        return Response({"volumes": [{"id": "vol-1", "name": "data", "droplet_ids": [1]}, {"id": "vol-2", "name": "same-name", "droplet_ids": []}]})

    monkeypatch.setattr(requests, "get", get)
    got = get_provider("digitalocean", {"api_token": "secret"}).fetch_server_snapshots([server("1"), server("2")], threading.Event())
    assert [s.id for s in got["1"].items] == ["disk-snap"]
    assert got["1"].items[0].kind == "disk" and got["1"].items[0].source_disk_id == "vol-1"
    assert got["2"].items == []


@pytest.mark.parametrize("code", [401, 403, 404, 500])
def test_snapshot_http_failures_are_errors_not_empty_or_unsupported(monkeypatch, code):
    monkeypatch.setattr(requests, "get", lambda *a, **kw: Response({}, code))
    results = get_provider("digitalocean", {"api_token": "secret"}).fetch_server_snapshots([server("1")], threading.Event())
    assert results["1"].state == "error"
    assert "secret" not in results["1"].error


def test_linode_only_manual_snapshots_and_isolates_failed_vm(monkeypatch):
    def get(url, **kw):
        if "/2/" in url:
            return Response({}, 403)
        return Response({"automatic": [{"id": 5}], "snapshot": {"current": {"id": 6, "label": "manual", "status": "successful", "created": "2026-12-14T00:00:00", "disks": [{"size": 1024}]}, "in_progress": None}})

    monkeypatch.setattr(requests, "get", get)
    results = get_provider("linode", {"api_token": "secret"}).fetch_server_snapshots([server("1"), server("2")], threading.Event())
    assert [s.id for s in results["1"].items] == ["6"]
    assert results["1"].items[0].size_gb == 1
    assert results["2"].state == "error"


def test_contabo_instance_snapshots_paginate(monkeypatch):
    p = get_provider("contabo", {})
    monkeypatch.setattr(p, "_access_token", lambda: "secret")
    calls = []

    def get(url, params, **kw):
        calls.append((url, params["page"]))
        return Response({"data": [{"snapshotId": f"s{params['page']}", "name": "manual", "createdDate": "2026-12-14T00:00:00Z"}], "_pagination": {"totalPages": 2}})

    monkeypatch.setattr(requests, "get", get)
    got = p.fetch_server_snapshots([server("1")], threading.Event())["1"]
    assert [s.id for s in got.items] == ["s1", "s2"]
    assert all("/compute/instances/1/snapshots" in u for u, _ in calls)


def test_nutanix_recovery_points_match_parent_vm_and_skip_cvm(monkeypatch):
    p = get_provider("nutanix", {})
    calls = []

    def entities(kind, path):
        calls.append((kind, path))
        for sid, vm in [("s1", "vm-1"), ("s2", "other")]:
            yield {"metadata": {"uuid": sid}, "spec": {"name": "rp", "resources": {"parent_vm_reference": {"uuid": vm}}},
                   "status": {"state": "COMPLETE", "resources": {"creation_time": "2026-12-14T00:00:00Z"}}}

    monkeypatch.setattr(p, "_entities", entities)
    got = p.fetch_server_snapshots([server(), server("cvm", extra={"is_cvm": True})], threading.Event())
    assert calls == [("vm_recovery_point", "vm_recovery_points")]
    assert [s.id for s in got["vm-1"].items] == ["s1"]
    assert got["vm-1"].items[0].size_gb is None
    assert got["cvm"].state == "unsupported"


def test_aws_uses_attached_volume_ids_in_region(monkeypatch):
    p = get_provider("aws", {})
    calls = []

    class Paginator:
        def __init__(self, name):
            self.name = name

        def paginate(self, **kw):
            calls.append((self.name, kw))
            if self.name == "describe_instances":
                yield {"Reservations": [{"Instances": [{"InstanceId": "vm-1", "BlockDeviceMappings": [{"DeviceName": "/dev/sda1", "Ebs": {"VolumeId": "vol-1"}}]}]}]}
            else:
                yield {"Snapshots": [{"SnapshotId": "s1", "VolumeId": "vol-1", "State": "completed", "VolumeSize": 20, "StartTime": NOW}]}
                yield {"Snapshots": [{"SnapshotId": "foreign", "VolumeId": "vol-other", "State": "completed"}]}

    monkeypatch.setattr(p, "_aws_client", lambda service, region: SimpleNamespace(get_paginator=Paginator))
    got = p.fetch_server_snapshots([server(region="eu-west-1")], threading.Event())["vm-1"]
    assert [s.id for s in got.items] == ["s1"]
    assert got.items[0].kind == "disk" and got.items[0].source_disk_id == "vol-1"
    assert calls[1][1]["OwnerIds"] == ["self"]


def test_gcp_uses_disk_numeric_identity_not_reused_disk_name(monkeypatch):
    from google.cloud import compute_v1

    p = get_provider("gcp", {"project_id": "project"})
    monkeypatch.setattr(p, "_gcp_credentials", lambda *a: None)
    disk_url = "https://www.googleapis.com/compute/v1/projects/project/zones/z/disks/disk1"
    instance = SimpleNamespace(id=123, disks=[SimpleNamespace(source=disk_url, device_name="boot")])
    monkeypatch.setattr(compute_v1, "InstancesClient", lambda **kw: SimpleNamespace(get=lambda **kw: instance))
    monkeypatch.setattr(compute_v1, "DisksClient", lambda **kw: SimpleNamespace(get=lambda **kw: SimpleNamespace(id=456)))
    monkeypatch.setattr(compute_v1, "RegionDisksClient", lambda **kw: SimpleNamespace())
    snaps = [SimpleNamespace(id=1, name="s1", source_disk=disk_url, source_disk_id="456", creation_timestamp="2026-12-14T00:00:00Z", status="READY", disk_size_gb=12),
             SimpleNamespace(id=2, name="wrong-generation", source_disk=disk_url, source_disk_id="999", creation_timestamp="", status="READY", disk_size_gb=12)]
    monkeypatch.setattr(compute_v1, "SnapshotsClient", lambda **kw: SimpleNamespace(list=lambda **kw: iter(snaps)))
    got = p.fetch_server_snapshots([server("123", zone="z")], threading.Event())["123"]
    assert [s.id for s in got.items] == ["1"]
    assert got.items[0].source_disk_name == "boot"


def test_azure_matches_managed_disk_and_ignores_other_vm(monkeypatch):
    from azure.mgmt import compute

    p = get_provider("azure", {"subscription_id": "sub"})
    monkeypatch.setattr(p, "_az_credential", lambda: None)
    disk_id = "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/disks/os"
    vm = SimpleNamespace(storage_profile=SimpleNamespace(os_disk=SimpleNamespace(managed_disk=SimpleNamespace(id=disk_id), name="os"), data_disks=[]))
    snaps = [SimpleNamespace(id="s1", name="snap", creation_data=SimpleNamespace(source_resource_id=disk_id.upper(), source_unique_id="current"), time_created=NOW, provisioning_state="Succeeded", disk_size_gb=10),
             SimpleNamespace(id="recreated", name="old-disk", creation_data=SimpleNamespace(source_resource_id=disk_id, source_unique_id="deleted-disk")),
             SimpleNamespace(id="s2", name="other", creation_data=SimpleNamespace(source_resource_id="/other"))]
    monkeypatch.setattr(compute, "ComputeManagementClient", lambda *a, **kw: SimpleNamespace(virtual_machines=SimpleNamespace(get=lambda *a: vm), disks=SimpleNamespace(get=lambda *a: SimpleNamespace(unique_id="current")), snapshots=SimpleNamespace(list=lambda: iter(snaps))))
    vm_id = "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/vm"
    got = p.fetch_server_snapshots([server(vm_id, extra={"resource_group": "rg"})], threading.Event())[vm_id]
    assert [s.id for s in got.items] == ["s1"]
    assert got.items[0].source_disk_id == disk_id


def test_ovh_dispatches_vps_cloud_and_dedicated(monkeypatch):
    p = get_provider("ovh", {})
    calls = []

    def get(path):
        calls.append(path)
        if path == "/vps/vps-1/snapshot":
            return {"name": "manual", "creationDate": "2026-12-14T00:00:00Z"}
        raise AssertionError(path)

    monkeypatch.setattr(p, "_ovh_connect", lambda: SimpleNamespace(get=get))
    got = p.fetch_server_snapshots([server("vps-1", extra={"type": "vps"}), server(extra={"type": "cloud", "project_id": "project"}), server("bare", extra={"type": "dedicated"})], threading.Event())
    assert got["vps-1"].items[0].name == "manual"
    assert got["vm-1"].state == "unsupported" and "source VM IDs" in got["vm-1"].error
    assert got["bare"].state == "unsupported"
    assert len(calls) == 1


def test_unsupported_provider_and_cancelled_fetch_make_no_network_calls():
    p = get_provider("hivelocity", {})
    assert p.fetch_server_snapshots([server()], threading.Event())["vm-1"].state == "unsupported"
    stopped = threading.Event()
    stopped.set()
    assert get_provider("digitalocean", {}).fetch_server_snapshots([server()], stopped) == {}
