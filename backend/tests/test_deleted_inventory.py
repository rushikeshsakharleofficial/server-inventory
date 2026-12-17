"""Only authoritative provider results may remove inventory records."""
from types import SimpleNamespace
import threading

import pytest
from fastapi import HTTPException

from app import models
from app.providers import get_provider
from app.providers.base import ServerNotFoundError
from app.routers import sync
from tests.test_micro_sync import MicroDB, Response, server


class PruneDB:
    def __init__(self, rows): self.rows,self.deleted=rows,[]
    def query(self,*a): return self
    def filter(self,*a): return self
    def order_by(self,*a): return self
    def populate_existing(self): return self
    def with_for_update(self): return self
    def all(self): return self.rows
    def delete(self,row): self.deleted.append(row.id)
    def commit(self): pass


def test_complete_inventory_removes_only_missing_source_owned_servers():
    rows=[models.Server(id=i,cloud_id=str(i),provider="nutanix",extra={"snapshot_inventory":{"source_credential_id":source}}) for i,source in [(1,7),(2,7),(3,8)]]
    db=PruneDB(rows)
    assert sync._prune_stale_servers(db,SimpleNamespace(id=7,provider="nutanix"),[{"cloud_id":"1"}])==1
    assert db.deleted==[2]


def test_successful_empty_inventory_removes_deleted_servers():
    db=PruneDB([models.Server(id=1,cloud_id="deleted",provider="nutanix",extra={"snapshot_inventory":{"source_credential_id":7}})])
    assert sync._prune_stale_servers(db,SimpleNamespace(id=7,provider="nutanix"),[])==1
    assert db.deleted==[1]


def test_incomplete_provider_inventory_reports_warning_for_pruning(monkeypatch):
    provider=SimpleNamespace(fetch_servers=lambda:[],warnings=[],server_inventory_complete=False)
    monkeypatch.setattr(sync,"get_provider",lambda *a:provider)
    rows,warnings,_=sync._fetch_provider_servers(SimpleNamespace(provider="test",config={}),threading.Event())
    assert rows==[] and any("cleanup skipped" in w for w in warnings)


def test_micro_sync_removes_only_target_when_provider_confirms_missing(monkeypatch):
    row=models.Server(id=1,cloud_id="vm-1",provider="nutanix",name="old",extra={"snapshot_inventory":{"source_credential_id":7}})
    credential=models.Credential(id=7,provider="nutanix",is_active=True,cred_type="api",config={})
    db=MicroDB(row,credential)
    deleted=[]
    db.delete=lambda item:deleted.append(item.id)
    def missing(*a): raise ServerNotFoundError()
    monkeypatch.setattr(sync,"get_provider",lambda *a:SimpleNamespace(fetch_server=missing))
    monkeypatch.setattr(sync.manager,"broadcast",lambda *a:None)
    with pytest.raises(HTTPException) as err:
        sync.micro_sync_server(db,1,"tester")
    assert err.value.status_code==410 and deleted==[1]
    assert 1 not in sync._micro_syncing


@pytest.mark.parametrize("status",[401,403,500])
def test_micro_sync_never_removes_server_on_provider_failure(monkeypatch,status):
    import requests

    row=models.Server(id=1,cloud_id="vm-1",provider="nutanix",name="old",extra={"snapshot_inventory":{"source_credential_id":7}})
    credential=models.Credential(id=7,provider="nutanix",is_active=True,cred_type="api",config={})
    db=MicroDB(row,credential)
    db.delete=lambda *a:pytest.fail("not proof of deletion")
    def failed(*a): raise requests.HTTPError(response=SimpleNamespace(status_code=status))
    monkeypatch.setattr(sync,"get_provider",lambda *a:SimpleNamespace(fetch_server=failed))
    with pytest.raises(HTTPException) as err:
        sync.micro_sync_server(db,1,"tester")
    assert err.value.status_code==502


def test_nutanix_primary_vm_404_is_typed_but_auth_error_is_not(monkeypatch):
    import requests

    p=get_provider("nutanix",{})
    monkeypatch.setattr(p,"_conn",lambda:("https://pc",{}))
    for status,error in [(404,ServerNotFoundError),(403,requests.HTTPError)]:
        response=requests.Response(); response.status_code=status
        monkeypatch.setattr(requests,"get",lambda *a,**kw:response)
        with pytest.raises(error): p.fetch_server(server())


def test_gcp_terminated_means_stopped_not_deleted():
    from app.providers.gcp import STATUS_MAP
    assert STATUS_MAP["TERMINATED"]=="stopped"


@pytest.mark.parametrize("source_warnings,snapshot_warning,expected",[(["partial inventory"],False,False),([],True,True),([],False,True)])
def test_full_sync_cleanup_requires_complete_inventory_not_successful_snapshots(monkeypatch,source_warnings,snapshot_warning,expected):
    calls=[]
    db=SimpleNamespace(add=lambda *a:None,commit=lambda:None,refresh=lambda row:setattr(row,"id",99),rollback=lambda:None)
    credential=SimpleNamespace(id=7,provider="nutanix",name="test")
    monkeypatch.setattr(sync,"_fetch_provider_servers",lambda *a:([],list(source_warnings),None))
    monkeypatch.setattr(sync,"_load_existing_servers_by_cloud_id",lambda *a:{})
    monkeypatch.setattr(sync,"_upsert_servers_in_batches",lambda *a:(0,0,[]))
    def snapshots(*args):
        if snapshot_warning: args[-1].append("snapshot API unavailable")
    monkeypatch.setattr(sync,"_sync_server_snapshots",snapshots)
    monkeypatch.setattr(sync,"_prune_stale_servers",lambda *a,**kw:calls.append(True) or 0)
    monkeypatch.setattr(sync,"_ssh_fetch_ips",lambda *a:None)
    monkeypatch.setattr(sync,"add_event_log",lambda *a,**kw:None)
    monkeypatch.setattr(sync.manager,"broadcast",lambda *a:None)
    sync._sync_one_credential(db,credential)
    assert bool(calls)==expected


def test_full_cleanup_preserves_server_confirmed_by_newer_micro_sync():
    from datetime import datetime,timedelta,timezone

    started=datetime.now(timezone.utc)
    row=models.Server(id=1,cloud_id="reappeared",provider="nutanix",last_synced=started+timedelta(seconds=1),extra={"snapshot_inventory":{"source_credential_id":7}})
    db=PruneDB([row])
    assert sync._prune_stale_servers(db,SimpleNamespace(id=7,provider="nutanix"),[],started)==0
    assert db.deleted==[]


def test_nutanix_short_page_marks_inventory_incomplete(monkeypatch):
    import requests
    import app.providers.nutanix as nx

    p=get_provider("nutanix",{})
    monkeypatch.setattr(p,"_conn",lambda:("https://pc",{}))
    monkeypatch.setattr(nx,"PAGE",1)
    def post(url,json,**kw):
        return Response({"metadata":{"total_matches":2},"entities":[{"metadata":{"uuid":"one"}}] if json["offset"]==0 else []})
    monkeypatch.setattr(requests,"post",post)
    assert len(list(p._entities("vm","vms")))==1
    assert any("cleanup skipped" in warning for warning in p.warnings)


def test_contabo_full_inventory_honors_native_pagination(monkeypatch):
    import requests

    p=get_provider("contabo",{})
    monkeypatch.setattr(p,"_access_token",lambda:"t")
    calls=[]
    def get(url,params,**kw):
        page=params["page"]; calls.append(page)
        return Response({"data":[{"instanceId":page,"name":"vm"}],"_pagination":{"totalPages":2,"totalElements":2}})
    monkeypatch.setattr(requests,"get",get)
    rows=p.fetch_servers()
    assert calls==[1,2] and len(rows)==2 and p.server_inventory_complete


def test_nutanix_complete_empty_inventory_is_authoritative(monkeypatch):
    import requests

    p=get_provider("nutanix",{})
    monkeypatch.setattr(p,"_conn",lambda:("https://pc",{}))
    monkeypatch.setattr(p,"_cvms",lambda:[])
    monkeypatch.setattr(requests,"post",lambda *a,**kw:Response({"metadata":{"total_matches":0},"entities":[]}))
    assert p.fetch_servers()==[] and p.server_inventory_complete and p.warnings==[]


def test_cleanup_never_removes_aws_servers_in_unqueried_regions():
    rows=[models.Server(id=i,cloud_id=str(i),provider="aws",region=region,extra={"snapshot_inventory":{"source_credential_id":7}}) for i,region in [(1,"us-east-1"),(2,"eu-west-1")]]
    db=PruneDB(rows)
    assert sync._prune_stale_servers(db,SimpleNamespace(id=7,provider="aws"),[],regions=("us-east-1",))==1
    assert db.deleted==[1]


def test_duplicate_pagination_ids_never_authorize_cleanup(monkeypatch):
    provider=SimpleNamespace(fetch_servers=lambda:[{"cloud_id":"same"},{"cloud_id":"same"}],warnings=[],server_inventory_complete=True)
    monkeypatch.setattr(sync,"get_provider",lambda *a:provider)
    result=sync._fetch_provider_servers(SimpleNamespace(provider="test",config={}),threading.Event())
    assert any("duplicate" in warning.lower() for warning in result[1])
