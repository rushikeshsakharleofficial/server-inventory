"""Micro-sync must use resource-scoped calls, never an account inventory fetch."""
from types import SimpleNamespace
import threading

import pytest
import requests

from app.providers import get_provider
from app.routers import sync
from app import models


def server(provider="nutanix", cloud_id="vm-1", **kw):
    return {"cloud_id": cloud_id, "provider": provider, "name": "vm", "region": "r", "zone": "z", "extra": {}, **kw}


class Response:
    def __init__(self, data):
        self.data = data

    def json(self):
        return self.data

    def raise_for_status(self):
        pass


@pytest.mark.parametrize("provider,body,suffix", [
    ("digitalocean", {"droplet": {"id": 1, "name": "vm"}}, "/droplets/1"),
    ("linode", {"id": 1, "label": "vm"}, "/linode/instances/1"),
    ("contabo", {"data": [{"instanceId": 1, "name": "vm"}]}, "/compute/instances/1"),
    ("hivelocity", {"deviceId": 1, "hostname": "vm", "powerStatus": "ON", "currentApp": "Ubuntu"}, "/device/1"),
])
def test_rest_provider_gets_exactly_one_server(monkeypatch, provider, body, suffix):
    p = get_provider(provider, {"api_token": "t", "api_key": "t"})
    if provider == "contabo":
        monkeypatch.setattr(p, "_access_token", lambda: "t")
    calls = []

    def get(url, **kw):
        calls.append(url)
        assert url.endswith(suffix)
        return Response(body)

    monkeypatch.setattr(requests, "get", get)
    monkeypatch.setattr(p, "fetch_servers", lambda: pytest.fail("whole-provider fetch"))
    got = p.fetch_server(server(provider, "1"))
    assert got["cloud_id"] == "1" and got["name"] == "vm"
    assert len(calls) == 1


def test_nutanix_gets_vm_directly(monkeypatch):
    p = get_provider("nutanix", {})
    monkeypatch.setattr(p, "_conn", lambda: ("https://pc", {}))
    calls = []

    def get(url, **kw):
        calls.append(url)
        return Response({"metadata": {"uuid": "vm-1"}, "status": {"name": "vm", "resources": {"power_state": "ON"}}})

    monkeypatch.setattr(requests, "get", get)
    monkeypatch.setattr(p, "fetch_servers", lambda: pytest.fail("whole-provider fetch"))
    got = p.fetch_server(server())
    assert calls == ["https://pc/api/nutanix/v3/vms/vm-1"]
    assert got["cloud_id"] == "vm-1" and got["status"] == "running"


def test_aws_gets_instance_by_id_and_region(monkeypatch):
    p = get_provider("aws", {})
    calls = []

    def describe(**kw):
        calls.append(kw)
        return {"Reservations": [{"Instances": [{"InstanceId": "vm-1", "State": {"Name": "running"}}]}]}

    monkeypatch.setattr(p, "_aws_client", lambda service, region: SimpleNamespace(describe_instances=describe))
    got = p.fetch_server(server("aws"))
    assert calls == [{"InstanceIds": ["vm-1"]}]
    assert got["status"] == "running"


def test_gcp_gets_original_resource_name_and_validates_numeric_id(monkeypatch):
    from google.cloud import compute_v1

    p = get_provider("gcp", {"project_id": "p"})
    monkeypatch.setattr(p, "_gcp_credentials", lambda *a: None)
    calls = []

    def get(**kw):
        calls.append(kw)
        return compute_v1.Instance(id=123, name="original", status="RUNNING")

    monkeypatch.setattr(compute_v1, "InstancesClient", lambda **kw: SimpleNamespace(get=get))
    got = p.fetch_server(server("gcp", "123", name="edited", extra={"instance_name": "original"}))
    assert calls[0]["instance"] == "original" and calls[0]["project"] == "p"
    assert got["cloud_id"] == "123"


def test_azure_gets_vm_by_arm_identity(monkeypatch):
    from azure.mgmt import compute, network

    p = get_provider("azure", {"subscription_id": "sub"})
    monkeypatch.setattr(p, "_az_credential", lambda: None)
    monkeypatch.setattr(p, "_vm_power_status", lambda *a: "running")
    monkeypatch.setattr(p, "_vm_ip_addresses", lambda *a: (None, None))
    vm_id = "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/vm"
    vm = SimpleNamespace(id=vm_id, name="vm", location="r", hardware_profile=None, storage_profile=None, tags={})
    calls = []

    def get(*args):
        calls.append(args)
        return vm

    monkeypatch.setattr(compute, "ComputeManagementClient", lambda *a, **kw: SimpleNamespace(virtual_machines=SimpleNamespace(get=get)))
    monkeypatch.setattr(network, "NetworkManagementClient", lambda *a, **kw: None)
    got = p.fetch_server(server("azure", vm_id))
    assert calls == [("rg", "vm")] and got["cloud_id"] == vm_id


def test_ovh_cloud_gets_instance_without_listing_project(monkeypatch):
    p = get_provider("ovh", {})
    calls = []

    def get(path):
        calls.append(path)
        assert path == "/cloud/project/project/instance/vm-1"
        return {"id": "vm-1", "name": "vm", "status": "ACTIVE"}

    monkeypatch.setattr(p, "_ovh_connect", lambda: SimpleNamespace(get=get))
    got = p.fetch_server(server("ovh", extra={"type": "cloud", "project_id": "project"}))
    assert got["cloud_id"] == "vm-1" and len(calls) == 1


def test_unsupported_provider_never_falls_back_to_inventory(monkeypatch):
    p = get_provider("cloudflare", {})
    monkeypatch.setattr(p, "fetch_servers", lambda: pytest.fail("whole-provider fetch"))
    with pytest.raises(NotImplementedError):
        p.fetch_server(server("cloudflare"))


def test_micro_sync_credential_must_match_recorded_source():
    row = models.Server(provider="nutanix", cloud_id="vm", extra={"snapshot_inventory": {"source_credential_id": 7}})
    credential = models.Credential(id=7, provider="nutanix", is_active=True, cred_type="api")
    db = SimpleNamespace(get=lambda cls, cid: credential)
    assert sync._micro_sync_credential(db, row).id == 7
    credential.provider = "aws"
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as err:
        sync._micro_sync_credential(db, row)
    assert err.value.status_code == 409


def test_nutanix_micro_snapshots_filter_vm_on_server_and_paginate(monkeypatch):
    p = get_provider("nutanix", {})
    monkeypatch.setattr(p, "_conn", lambda: ("https://pc", {}))
    calls = []

    def get(url, params, **kw):
        calls.append((url, params.copy()))
        return Response({"data": [{"extId": f"rp-{params['$page']}", "name": "recovery", "creationTime": "2026-12-15T00:00:00Z", "status": "COMPLETE", "vmRecoveryPoints": [{"extId": f"vm-rp-{params['$page']}", "vmExtId": "vm-1"}]}], "metadata": {"totalAvailableResults": 2}})

    monkeypatch.setattr(requests, "get", get)
    monkeypatch.setattr(p, "_entities", lambda *a: pytest.fail("full recovery-point inventory"))
    got = p.fetch_server_snapshots([server()], threading.Event(), targeted=True)["vm-1"]
    assert [s.id for s in got.items] == ["vm-rp-0", "vm-rp-1"]
    assert all("vmExtId eq 'vm-1'" in c[1]["$filter"] for c in calls)
    assert [c[1]["$page"] for c in calls] == [0, 1]


class MicroDB:
    def __init__(self, row, credential):
        self.row, self.credential, self.events = row, credential, []

    def get(self, model, key):
        return self.row if model is models.Server and key == self.row.id else self.credential if model is models.Credential else None

    def query(self, *a): return self
    def filter(self, *a): return self
    def populate_existing(self): return self
    def with_for_update(self): return self
    def one_or_none(self): return self.row
    def commit(self): pass
    def rollback(self): pass
    def add(self, event): self.events.append(event)


def test_micro_sync_changes_only_target_and_preserves_notes_and_ssh(monkeypatch):
    from app.snapshots import SnapshotFetch, VmSnapshot

    row = models.Server(id=1, provider="nutanix", cloud_id="vm-1", name="old", status="stopped", notes="keep", ssh_info={"hostname":"keep"}, extra={"snapshot_inventory":{"source_credential_id":7,"items":[]}})
    credential = models.Credential(id=7, provider="nutanix", is_active=True, cred_type="api", config={})
    calls = []

    def fetch_one(view):
        calls.append(view["cloud_id"])
        return server(status="running")

    def snapshots(views, cancelled, *, targeted=False):
        assert [v["cloud_id"] for v in views] == ["vm-1"]
        assert targeted
        return {"vm-1": SnapshotFetch(items=[VmSnapshot(id="s1",name="s1",kind="vm")])}

    monkeypatch.setattr(sync, "get_provider", lambda *a: SimpleNamespace(fetch_server=fetch_one, fetch_server_snapshots=snapshots))
    monkeypatch.setattr(sync.manager, "broadcast", lambda *a: None)
    got = sync.micro_sync_server(MicroDB(row, credential), 1, "tester")
    assert calls == ["vm-1"] and got is row
    assert row.status == "running" and row.notes == "keep" and row.ssh_info == {"hostname":"keep"}
    assert row.extra["snapshot_inventory"]["items"][0]["id"] == "s1"


def test_micro_sync_rejects_duplicate_without_provider_calls(monkeypatch):
    from fastapi import HTTPException

    sync._micro_syncing.add(1)
    try:
        with pytest.raises(HTTPException) as err:
            sync.micro_sync_server(None, 1, "tester")
        assert err.value.status_code == 409
    finally:
        sync._micro_syncing.discard(1)


def test_digitalocean_micro_snapshots_use_only_droplet_and_attached_volume_endpoints(monkeypatch):
    p = get_provider("digitalocean", {"api_token":"t"})
    calls = []

    def get(url, **kw):
        calls.append(url)
        assert url.endswith("/droplets/1/snapshots") or url.endswith("/volumes/vol-1/snapshots")
        return Response({"snapshots":[{"id":len(calls),"name":"snapshot"}]})

    monkeypatch.setattr(requests,"get",get)
    got = p.fetch_server_snapshots([server("digitalocean","1",extra={"volume_ids":["vol-1"]})],threading.Event(),targeted=True)["1"]
    assert [s.kind for s in got.items] == ["vm","disk"] and len(calls)==2


def test_aws_micro_snapshots_apply_instance_and_volume_filters(monkeypatch):
    p = get_provider("aws", {})
    calls = []

    class Pages:
        def __init__(self,name): self.name=name
        def paginate(self,**kw):
            calls.append((self.name,kw))
            if self.name=="describe_instances":
                return [{"Reservations":[{"Instances":[{"InstanceId":"vm-1","BlockDeviceMappings":[{"Ebs":{"VolumeId":"vol-1"}}]}]}]}]
            return [{"Snapshots":[]}]

    monkeypatch.setattr(p,"_aws_client",lambda *a:SimpleNamespace(get_paginator=Pages))
    p.fetch_server_snapshots([server("aws")],threading.Event(),targeted=True)
    assert calls[0][1] == {"InstanceIds":["vm-1"]}
    assert calls[1][1]["Filters"] == [{"Name":"volume-id","Values":["vol-1"]}]


def test_gcp_micro_snapshots_filter_source_disk_on_server(monkeypatch):
    from google.cloud import compute_v1

    p=get_provider("gcp",{"project_id":"p"})
    monkeypatch.setattr(p,"_gcp_credentials",lambda *a:None)
    source="https://www.googleapis.com/compute/v1/projects/p/zones/z/disks/d"
    monkeypatch.setattr(compute_v1,"InstancesClient",lambda **kw:SimpleNamespace(get=lambda **kw:SimpleNamespace(id=1,disks=[SimpleNamespace(source=source,device_name="data")])) )
    monkeypatch.setattr(compute_v1,"DisksClient",lambda **kw:SimpleNamespace(get=lambda **kw:SimpleNamespace(id=456)))
    monkeypatch.setattr(compute_v1,"RegionDisksClient",lambda **kw:None)
    calls=[]
    def snapshots(*, request, timeout):
        calls.append(request)
        return []
    monkeypatch.setattr(compute_v1,"SnapshotsClient",lambda **kw:SimpleNamespace(list=snapshots))
    p.fetch_server_snapshots([server("gcp","1")],threading.Event(),targeted=True)
    assert calls[0]["filter"] == 'sourceDiskId = "456"'


def test_azure_micro_snapshots_query_only_source_disk_resources(monkeypatch):
    from azure.mgmt import compute

    p=get_provider("azure",{"subscription_id":"sub"})
    monkeypatch.setattr(p,"_az_credential",lambda:None)
    monkeypatch.setattr(p,"_az_token",lambda:"t")
    disk_id="/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/disks/d"
    vm=SimpleNamespace(storage_profile=SimpleNamespace(os_disk=SimpleNamespace(name="d",managed_disk=SimpleNamespace(id=disk_id)),data_disks=[]))
    client=SimpleNamespace(virtual_machines=SimpleNamespace(get=lambda *a:vm),disks=SimpleNamespace(get=lambda *a:SimpleNamespace(unique_id="unique")),snapshots=SimpleNamespace(list=lambda:pytest.fail("subscription snapshot scan")))
    monkeypatch.setattr(compute,"ComputeManagementClient",lambda *a,**kw:client)
    def post(url,json,**kw):
        assert "Microsoft.ResourceGraph/resources" in url
        assert disk_id.lower() in json["query"].lower() and json["subscriptions"]==["sub"]
        return Response({"data":[{"id":"s1","name":"snapshot","properties":{"creationData":{"sourceResourceId":disk_id,"sourceUniqueId":"unique"},"provisioningState":"Succeeded"}}]})
    monkeypatch.setattr(requests,"post",post)
    vm_id="/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/vm"
    got=p.fetch_server_snapshots([server("azure",vm_id)],threading.Event(),targeted=True)[vm_id]
    assert [s.id for s in got.items]==["s1"]


def test_micro_sync_requires_server_sync_permission():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app import auth
    from app.database import get_db
    from app.routers.servers import router

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_db] = lambda: SimpleNamespace(get=lambda *a: None, rollback=lambda: None)
    user = models.User(username="test", role="read", permissions={}, groups=[])
    app.dependency_overrides[auth.get_current_user] = lambda: user
    client = TestClient(app)
    assert client.post("/api/servers/1/sync").status_code == 403
    user.permissions = {"servers": ["sync"]}
    assert client.post("/api/servers/1/sync").status_code == 404


def test_snapshot_failure_preserves_cache_after_metadata_update(monkeypatch):
    from datetime import datetime, timezone
    from app.snapshots import SnapshotFetch, VmSnapshot, merge_snapshot_inventory

    old = merge_snapshot_inventory(None, SnapshotFetch(items=[VmSnapshot(id="old",name="old",kind="vm")]),7,datetime(2026,1,1,tzinfo=timezone.utc))
    row=models.Server(id=1,cloud_id="vm-1",provider="nutanix",name="vm",status="stopped",extra={"snapshot_inventory":old})
    credential=models.Credential(id=7,provider="nutanix",is_active=True,cred_type="api",config={})
    def failed(*a,**kw): raise RuntimeError("secret-provider-token")
    monkeypatch.setattr(sync,"get_provider",lambda *a:SimpleNamespace(fetch_server=lambda *a:server(status="running"),fetch_server_snapshots=failed))
    monkeypatch.setattr(sync.manager,"broadcast",lambda *a:None)
    db=MicroDB(row,credential)
    got=sync.micro_sync_server(db,1,"tester")
    assert got.status=="running" and got.extra["snapshot_inventory"]["state"]=="error"
    assert got.extra["snapshot_inventory"]["items"]==old["items"]
    assert got.extra["snapshot_inventory"]["last_synced"]==old["last_synced"]
    assert "secret" not in got.extra["snapshot_inventory"]["error"]


def test_micro_sync_never_updates_a_different_resource_and_releases_guard(monkeypatch):
    from fastapi import HTTPException

    row=models.Server(id=1,cloud_id="vm-1",provider="nutanix",name="vm",status="stopped",extra={"snapshot_inventory":{"source_credential_id":7}})
    credential=models.Credential(id=7,provider="nutanix",is_active=True,cred_type="api",config={})
    monkeypatch.setattr(sync,"get_provider",lambda *a:SimpleNamespace(fetch_server=lambda *a:server(cloud_id="other",status="running")))
    with pytest.raises(HTTPException) as err:
        sync.micro_sync_server(MicroDB(row,credential),1,"tester")
    assert err.value.status_code==502 and row.status=="stopped" and 1 not in sync._micro_syncing


def test_legacy_server_with_multiple_credentials_requires_full_sync():
    from fastapi import HTTPException

    class Query:
        def filter(self,*a): return self
        def limit(self,*a): return self
        def all(self): return [object(),object()]
    row=models.Server(provider="nutanix",cloud_id="vm",extra={})
    with pytest.raises(HTTPException) as err:
        sync._micro_sync_credential(SimpleNamespace(query=lambda *a:Query()),row)
    assert err.value.status_code==409


def test_gcp_legacy_identity_lookup_uses_sdk_request_filter(monkeypatch):
    from google.cloud import compute_v1

    p=get_provider("gcp",{"project_id":"p"})
    monkeypatch.setattr(p,"_gcp_credentials",lambda *a:None)
    calls=[]
    def filtered_list(*,request,timeout):
        calls.append(request)
        return [compute_v1.Instance(id=123,name="original",status="RUNNING")]
    monkeypatch.setattr(compute_v1,"InstancesClient",lambda **kw:SimpleNamespace(list=filtered_list))
    got=p.fetch_server(server("gcp","123",name="edited"))
    assert got["cloud_id"]=="123" and calls==[{"project":"p","zone":"z","filter":'id = "123"'}]
