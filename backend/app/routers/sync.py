import random
import threading
import concurrent.futures
import time
from typing import Annotated
from fastapi import APIRouter, Depends, BackgroundTasks, Query, HTTPException
from psycopg2 import errors
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session
from datetime import datetime, timezone
from .. import models, schemas
from ..database import get_db, DATABASE_URL
from ..providers import get_provider
from ..providers.base import ServerNotFoundError
from ..auth import require_perm
from ..crypto import decrypt_config
from ..event_log_utils import add_event_log
from ..snapshots import merge_snapshot_inventory, preserve_snapshot_inventory, snapshot_failure
from ..ssh_utils import fetch_ssh_ips
from ..ws_manager import manager
from .resource_map import invalidate_cache as _invalidate_map_cache
from .servers import _server_all_ips, _resolve_rdns_concurrent, _rdns_setting_enabled

router = APIRouter(prefix="/api/sync", tags=["sync"])

_SYNC_STOPPED_MSG = "Sync stopped by user"

SYNC_BATCH_SIZE: int = 100
SYNC_BATCH_DELAY_S: float = 0.02
DEADLOCK_RETRIES: int = 3
SYNC_PROVIDER_PARALLELISM: int = 8
FETCH_TIMEOUT_S: int = 300
MICRO_SYNC_TIMEOUT_S = 60
_micro_syncing: set[int] = set()
_micro_sync_lock = threading.Lock()


def _get_default_ssh(db):
    return db.query(models.SSHCredential).filter(models.SSHCredential.is_default.is_(True)).first()


def _ssh_fetch_ips(db, servers: list) -> None:
    """Best-effort: SSH each server using its assigned key (fallback to default).

    RDNS for every touched address is refreshed here, once per sync — not on
    IP Inventory page load. This is the only place ssh_info.all_ips changes,
    so it's the only place that needs to keep IpRdnsCache current.
    """
    if not servers:
        return
    default_cred = _get_default_ssh(db)
    changed_servers: list = []
    for svr in servers:
        host = svr.public_ip or svr.private_ip
        if not host:
            continue
        cred = svr.ssh_credential or default_cred
        if not cred:
            continue
        ips = fetch_ssh_ips(host, cred)
        if ips:
            svr.ssh_info = {**(svr.ssh_info or {}), "all_ips": ips}
            changed_servers.append(svr)
    if changed_servers:
        db.commit()
        if _rdns_setting_enabled(db):
            addrs = {cidr.split("/")[0] for svr in changed_servers for cidr in _server_all_ips(svr)}
            if addrs:
                _resolve_rdns_concurrent(db, addrs)

# Per-log cancellation events (process-local — single worker only)
_stop_events: dict[int, threading.Event] = {}


def _get_active_providers(db: Session) -> list[str]:
    rows = (
        db.query(models.Credential.provider)
        .filter(models.Credential.is_active.is_(True), models.Credential.cred_type == "api")
        .distinct()
        .all()
    )
    return [provider for (provider,) in rows if provider]


def _fetch_with_timeout(fetch, stop_event, timeout: float | None = None):
    """Bound provider work; abandoned workers receive cancellation and never own a DB session."""
    if stop_event.is_set():
        raise RuntimeError(_SYNC_STOPPED_MSG)

    cancelled = threading.Event()
    budget = FETCH_TIMEOUT_S if timeout is None else timeout
    # No `with`: leaving the block would wait for a hung call and defeat the timeout.
    ex = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    try:
        future = ex.submit(fetch, cancelled)
        deadline = time.monotonic() + budget
        while True:
            try:
                result = future.result(timeout=min(1.0, budget))
                if stop_event.is_set():
                    raise RuntimeError(_SYNC_STOPPED_MSG)
                return result
            except concurrent.futures.TimeoutError:
                if future.done():
                    future.result()  # Propagate provider timeouts, including completion races.
                    continue
                if stop_event.is_set():
                    raise RuntimeError(_SYNC_STOPPED_MSG)
                if time.monotonic() >= deadline:
                    raise RuntimeError(f"Provider fetch timed out after {budget} seconds")
    finally:
        cancelled.set()
        ex.shutdown(wait=False, cancel_futures=True)


def _fetch_provider_servers(cred, stop_event) -> tuple[list, list[str], tuple[str, ...] | None]:
    provider = get_provider(cred.provider, decrypt_config(cred.config or {}))
    servers = _fetch_with_timeout(lambda cancelled: provider.fetch_servers(), stop_event)
    warnings = list(provider.warnings)
    if not getattr(provider, "server_inventory_complete", False):
        warnings.append("Server inventory is incomplete; deletion cleanup skipped")
    ids = [s.get("cloud_id") for s in servers]
    if any(not cloud_id for cloud_id in ids) or len(ids) != len(set(ids)):
        warnings.append("Missing or duplicate cloud server identities; deletion cleanup skipped")
    return servers, warnings, getattr(provider, "server_inventory_regions", None)


def _micro_sync_credential(db, server):
    source = (server.extra or {}).get("snapshot_inventory") or {}
    credential_id = source.get("source_credential_id")
    if credential_id is not None:
        credential = db.get(models.Credential, credential_id)
        if credential and credential.provider == server.provider and credential.is_active and credential.cred_type == "api":
            return credential
        raise HTTPException(409, "The source credential is unavailable; update it or run a full sync")
    credentials = db.query(models.Credential).filter(
        models.Credential.provider == server.provider, models.Credential.is_active.is_(True), models.Credential.cred_type == "api",
    ).limit(2).all()
    if len(credentials) != 1:
        raise HTTPException(409, "Run a full sync once to associate this server with its source credential")
    return credentials[0]


def _locked_micro_server(db, server_id, cloud_id, provider, credential_id):
    row = (db.query(models.Server).filter(models.Server.id == server_id)
           .populate_existing().with_for_update().one_or_none())
    if row is None:
        raise HTTPException(404, "Server not found")
    source_id = ((row.extra or {}).get("snapshot_inventory") or {}).get("source_credential_id")
    if row.cloud_id != cloud_id or row.provider != provider or source_id not in (None, credential_id):
        raise HTTPException(409, "Server identity changed during sync; retry")
    return row


def micro_sync_server(db, server_id: int, username: str):
    """Refresh exactly one existing server. Full discovery, pruning, SSH, and cron stay separate."""
    with _micro_sync_lock:
        if server_id in _micro_syncing:
            raise HTTPException(409, "This server is already syncing")
        _micro_syncing.add(server_id)
    try:
        row = db.get(models.Server, server_id)
        if row is None:
            raise HTTPException(404, "Server not found")
        if not row.cloud_id or row.provider == "custom":
            raise HTTPException(400, "This server has no cloud resource to sync; use SSH sync")
        credential = _micro_sync_credential(db, row)
        credential_id, provider_name, cloud_id = credential.id, row.provider, row.cloud_id
        provider = get_provider(provider_name, decrypt_config(credential.config or {}))
        view = {"cloud_id": cloud_id, "provider": provider_name, "name": row.name, "region": row.region, "zone": row.zone, "extra": row.extra or {}}
        db.commit()  # Do not hold a database transaction open across provider requests.
        started_at, deadline = datetime.now(timezone.utc), time.monotonic() + MICRO_SYNC_TIMEOUT_S
        stopped = threading.Event()
        raw = _fetch_with_timeout(lambda cancelled: provider.fetch_server(view), stopped, timeout=MICRO_SYNC_TIMEOUT_S)
        if raw.get("cloud_id") != cloud_id or raw.get("provider") != provider_name:
            raise ValueError("Provider returned a different server identity")
        normalized = schemas.ServerBase.model_validate(raw).model_dump(exclude_unset=True)
        normalized["cloud_id"] = cloud_id
        row = _locked_micro_server(db, server_id, cloud_id, provider_name, credential_id)
        if row.last_synced and row.last_synced > started_at:
            raise HTTPException(409, "Another sync refreshed this server; retry if needed")
        _upsert_one_server(db, normalized, {cloud_id: row}, set(), credential_id)
        db.commit()
        try:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Micro-sync time budget exhausted")
            snapshots = _fetch_with_timeout(lambda cancelled: provider.fetch_server_snapshots([raw], cancelled, targeted=True), stopped, timeout=remaining)
            fetched = snapshots.get(cloud_id) or snapshot_failure()
        except Exception as exc:
            fetched = snapshot_failure(exc)
        row = _locked_micro_server(db, server_id, cloud_id, provider_name, credential_id)
        extra = row.extra or {}
        row.extra = {**extra, "snapshot_inventory": merge_snapshot_inventory(
            extra.get("snapshot_inventory"), fetched, credential_id, started_at, completed_at=datetime.now(timezone.utc),
        )}
        add_event_log(db, source="sync", resource=f"server:{server_id}", event="Server micro-sync completed", owner=username,
                      severity="warning" if fetched.state == "error" else "info", message="VM details refreshed; snapshot retrieval failed" if fetched.state == "error" else "Server details and snapshots refreshed", tags=[provider_name])
        db.commit()
        _invalidate_map_cache(f"server:{server_id}")
        manager.broadcast({"type": "server_list_changed", "server_id": server_id})
        return row
    except ServerNotFoundError:
        row = _locked_micro_server(db, server_id, cloud_id, provider_name, credential_id)
        if row.last_synced and row.last_synced > started_at:
            db.rollback()
            raise HTTPException(409, "Another sync refreshed this server; retry if needed")
        db.delete(row)
        add_event_log(db, source="sync", resource=f"server:{server_id}", event="Deleted server removed from inventory", owner=username,
                      message="The primary cloud server lookup confirmed the resource no longer exists", tags=[provider_name])
        db.commit()
        _invalidate_map_cache(f"server:{server_id}")
        manager.broadcast({"type": "server_list_changed", "server_id": server_id})
        raise HTTPException(410, "This server no longer exists in the provider and was removed from inventory")
    except HTTPException:
        db.rollback()
        raise
    except NotImplementedError:
        db.rollback()
        raise HTTPException(400, "Per-server cloud sync is unavailable for this resource")
    except Exception:
        db.rollback()
        add_event_log(db, source="sync", resource=f"server:{server_id}", event="Server micro-sync failed", owner=username,
                      severity="warning", message="Could not refresh this server; check provider access and retry")
        db.commit()
        raise HTTPException(502, "Could not refresh this server; check provider access and retry")
    finally:
        with _micro_sync_lock:
            _micro_syncing.discard(server_id)


def _sync_server_snapshots(db, cred, servers: list[dict], stop_event, warnings: list[str]) -> None:
    if not servers:
        return
    attempted_at = datetime.now(timezone.utc)
    try:
        provider = get_provider(cred.provider, decrypt_config(cred.config or {}))
        fetched = _fetch_with_timeout(lambda cancelled: provider.fetch_server_snapshots(servers, cancelled), stop_event)
    except Exception as exc:
        if stop_event.is_set():
            raise RuntimeError(_SYNC_STOPPED_MSG)
        snapshot_failure(exc)  # logs type/status
        fetched = {}
    completed_at = datetime.now(timezone.utc)
    failed = 0
    ids = sorted({s["cloud_id"] for s in servers if s.get("cloud_id")})
    for start in range(0, len(ids), SYNC_BATCH_SIZE):
        if stop_event.is_set():
            raise RuntimeError(_SYNC_STOPPED_MSG)
        # Reload and lock before replacing JSONB so concurrent metadata updates survive.
        rows = (db.query(models.Server)
                .filter(models.Server.provider == cred.provider, models.Server.cloud_id.in_(ids[start:start + SYNC_BATCH_SIZE]))
                .order_by(models.Server.id).populate_existing().with_for_update().all())
        for row in rows:
            extra = row.extra or {}
            previous = extra.get("snapshot_inventory") or {}
            if previous.get("source_credential_id") != cred.id:
                continue
            result = fetched.get(row.cloud_id) or snapshot_failure()
            inventory = merge_snapshot_inventory(previous, result, cred.id, attempted_at, completed_at=completed_at)
            row.extra = {**extra, "snapshot_inventory": inventory}
            failed += inventory["state"] == "error"
        db.commit()
    if failed:
        warnings.append(f"Snapshot retrieval failed for {failed} server(s); previous snapshots retained where available")


def _load_existing_servers_by_cloud_id(db, srv_list: list, provider_name: str) -> dict:
    cloud_ids = [s.get("cloud_id") for s in srv_list if s.get("cloud_id")]
    existing_map: dict[str, models.Server] = {}
    if not cloud_ids:
        return existing_map
    for obj in (
        db.query(models.Server)
        .filter(models.Server.cloud_id.in_(cloud_ids), models.Server.provider == provider_name)
        .all()
    ):
        if obj.cloud_id:
            existing_map[obj.cloud_id] = obj
    return existing_map


def _upsert_one_server(db, srv: dict, existing_map: dict, allowed_cols: set, credential_id: int) -> tuple[bool, models.Server | None]:
    """Updates an existing Server row or creates a new one from a provider's
    raw server dict. Returns (was_update, newly_created_server_or_None)."""
    cloud_id = srv.get("cloud_id")
    existing = existing_map.get(cloud_id) if cloud_id else None
    srv = {**srv, "extra": preserve_snapshot_inventory(srv.get("extra") or {}, (existing.extra or {}) if existing else {}, credential_id)}

    if existing:
        old_status = existing.status
        for k, v in srv.items():
            if hasattr(existing, k):
                setattr(existing, k, v)
        existing.last_synced = datetime.now(timezone.utc)
        if old_status != existing.status:
            manager.broadcast({
                "type": "server_status_changed",
                "server_id": existing.id,
                "server_name": existing.name,
                "provider": existing.provider,
                "old_status": old_status,
                "new_status": existing.status,
            })
        return True, None

    new_srv = models.Server(**{k: v for k, v in srv.items() if k in allowed_cols})
    new_srv.last_synced = datetime.now(timezone.utc)
    db.add(new_srv)
    return False, new_srv


def _upsert_servers_in_batches(db, log, cred, srv_list: list, existing_map: dict, stop_event) -> tuple[int, int, list]:
    """Upserts srv_list in SYNC_BATCH_SIZE chunks, committing and
    broadcasting progress after each batch. Returns (added, updated, new_servers)."""
    allowed_cols = {c.key for c in models.Server.__table__.columns}
    new_servers: list[models.Server] = []
    added = updated = 0
    total = len(srv_list)

    for batch_start in range(0, total, SYNC_BATCH_SIZE):
        if stop_event.is_set():
            raise RuntimeError(_SYNC_STOPPED_MSG)

        for attempt in range(DEADLOCK_RETRIES + 1):
            b_added = b_updated = 0
            b_new: list[models.Server] = []
            try:
                batch = srv_list[batch_start:batch_start + SYNC_BATCH_SIZE]
                cloud_ids = {s["cloud_id"] for s in batch if s.get("cloud_id")}
                if cloud_ids:
                    fresh = (db.query(models.Server)
                             .filter(models.Server.provider == cred.provider, models.Server.cloud_id.in_(cloud_ids))
                             .order_by(models.Server.id).populate_existing().with_for_update().all())
                    for cloud_id in cloud_ids:
                        existing_map.pop(cloud_id, None)
                    existing_map.update({row.cloud_id: row for row in fresh})
                for srv in batch:
                    was_update, new_srv = _upsert_one_server(db, srv, existing_map, allowed_cols, cred.id)
                    if new_srv is not None and new_srv.cloud_id:
                        existing_map[new_srv.cloud_id] = new_srv  # same id twice in one fetch
                    if was_update:
                        b_updated += 1
                    else:
                        b_added += 1
                        b_new.append(new_srv)
                db.commit()
                break
            except OperationalError as exc:
                # Postgres deadlock (another sync touching the same rows): roll the batch back and redo it.
                db.rollback()
                for n in b_new:  # rolled-back inserts must not stay in the lookup map
                    existing_map.pop(n.cloud_id, None)
                if not isinstance(exc.orig, errors.DeadlockDetected) or attempt == DEADLOCK_RETRIES:
                    raise
                time.sleep(random.uniform(0.2, 1.0) * (attempt + 1))
        added += b_added
        updated += b_updated
        new_servers.extend(b_new)
        manager.broadcast({
            "type": "sync_progress",
            "log_id": log.id,
            "provider": cred.provider,
            "processed": min(batch_start + SYNC_BATCH_SIZE, total),
            "total": total,
            "added": added,
            "updated": updated,
        })
        if batch_start + SYNC_BATCH_SIZE < total:
            time.sleep(SYNC_BATCH_DELAY_S)

    return added, updated, new_servers


def _prune_stale_servers(db, cred, srv_list: list, observed_at: datetime | None = None,
                         *, regions: tuple[str, ...] | None = None) -> int:
    """Only a complete, successful inventory may prune its own credential's rows."""
    observed_at = observed_at or datetime.now(timezone.utc)
    if cred.provider == "aws" and regions is None:
        return 0
    present = {s["cloud_id"] for s in srv_list if s.get("cloud_id")}
    rows = (db.query(models.Server)
            .filter(models.Server.provider == cred.provider,
                    models.Server.extra["snapshot_inventory"]["source_credential_id"].astext == str(cred.id))
            .order_by(models.Server.id).populate_existing().with_for_update().all())
    removed = 0
    for row in rows:
        source_id = ((row.extra or {}).get("snapshot_inventory") or {}).get("source_credential_id")
        if row.provider != cred.provider or source_id != cred.id or not row.cloud_id or row.cloud_id in present:
            continue
        if regions is not None and row.region not in regions:
            continue
        if row.last_synced and row.last_synced > observed_at:
            continue  # A concurrent micro-sync has confirmed this VM still exists.
        db.delete(row)
        removed += 1
    db.commit()
    return removed


def _sync_one_credential(db, cred) -> None:
    from ..stats_utils import take_snapshot

    log = models.SyncLog(provider=cred.provider, credential_name=cred.name, status="running")
    db.add(log)
    db.commit()
    db.refresh(log)

    stop_event = threading.Event()
    _stop_events[log.id] = stop_event
    manager.broadcast({"type": "sync_started", "log_id": log.id, "provider": cred.provider})

    added = updated = 0
    warnings: list[str] = []
    error = None
    try:
        inventory_started_at = datetime.now(timezone.utc)
        srv_list, warnings, regions = _fetch_provider_servers(cred, stop_event)
        inventory_complete = not warnings
        if stop_event.is_set():
            raise RuntimeError(_SYNC_STOPPED_MSG)

        existing_map = _load_existing_servers_by_cloud_id(db, srv_list, cred.provider)
        added, updated, new_servers = _upsert_servers_in_batches(
            db, log, cred, srv_list, existing_map, stop_event
        )

        try:
            _sync_server_snapshots(db, cred, srv_list, stop_event, warnings)
        except Exception:
            db.rollback()
            if stop_event.is_set():
                raise RuntimeError(_SYNC_STOPPED_MSG)
            warnings.append("Snapshot inventory could not be saved; server updates completed")

        if inventory_complete and not stop_event.is_set():
            removed = _prune_stale_servers(db, cred, srv_list, inventory_started_at, regions=regions)
            if removed:
                warnings.append(f"servers_removed={removed}")

        # SSH IP fetch — best-effort, runs after provider sync
        _ssh_fetch_ips(db, list(dict.fromkeys([*existing_map.values(), *new_servers])))

        try:
            take_snapshot(db)
        except Exception:  # noqa: BLE001 — snapshot failure must not abort the sync
            pass

    except Exception as exc:
        error = str(exc)
        db.rollback()
    finally:
        _stop_events.pop(log.id, None)

    log.status = "failed" if error else "success"
    log.servers_added = added
    log.servers_updated = updated
    log.error_message = error
    log.completed_at = datetime.now(timezone.utc)
    add_event_log(
        db,
        severity="error" if error else "warning" if warnings else "info",
        source="sync",
        resource=cred.provider,
        event="Provider sync failed" if error else "Provider sync completed",
        status="open" if error else "resolved",
        owner="system",
        message=error or "; ".join([f"servers_added={added}, servers_updated={updated}", *warnings]),
        tags=[cred.provider],
    )
    db.commit()

    _invalidate_map_cache()
    manager.broadcast({
        "type": "sync_complete",
        "log_id": log.id,
        "provider": cred.provider,
        "status": log.status,
        "servers_added": log.servers_added,
        "servers_updated": log.servers_updated,
        "error_message": log.error_message,
    })


def _run_sync(provider_name: str | None, db_url: str, credential_id: int | None = None) -> None:
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(db_url, pool_pre_ping=True)
    db = sessionmaker(bind=engine)()

    try:
        q = db.query(models.Credential).filter(
            models.Credential.is_active.is_(True),
            models.Credential.cred_type == "api",
        )
        if provider_name:
            q = q.filter(models.Credential.provider == provider_name)
        if credential_id is not None:
            q = q.filter(models.Credential.id == credential_id)

        for cred in q.all():
            _sync_one_credential(db, cred)
    finally:
        db.close()


def _run_sync_all_parallel(db_url: str) -> None:
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(db_url, pool_pre_ping=True)
    db = sessionmaker(bind=engine)()
    try:
        providers = _get_active_providers(db)
    finally:
        db.close()

    if not providers:
        return

    max_workers = min(len(providers), SYNC_PROVIDER_PARALLELISM)
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
        futures = [ex.submit(_run_sync, provider, db_url) for provider in providers]
        for future in concurrent.futures.as_completed(futures):
            future.result()


@router.post("")
def trigger_sync(
    background_tasks: BackgroundTasks,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("sync", "write"))],
    provider: str | None = None,
    credential_id: int | None = None,
) -> dict[str, str]:
    if credential_id is not None:
        cred = db.get(models.Credential, credential_id)
        if cred is None:
            raise HTTPException(status_code=404, detail="Credential not found")
        provider = cred.provider
    add_event_log(
        db,
        source="sync",
        resource=provider or "all",
        event="Sync requested",
        owner=getattr(_, "username", None),
        message=f"provider={provider or 'all'}" + (f", credential_id={credential_id}" if credential_id is not None else ""),
    )
    db.commit()
    if provider:
        background_tasks.add_task(_run_sync, provider, DATABASE_URL, credential_id)
    else:
        background_tasks.add_task(_run_sync_all_parallel, DATABASE_URL)
    return {"message": "Sync started", "provider": provider or "all"}


@router.post("/stop")
def stop_sync(
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("sync", "write"))],
    log_id: Annotated[int | None, Query()] = None,
) -> dict[str, list[int]]:
    """Stop one or all running syncs."""
    now = datetime.now(timezone.utc)
    stopped_ids = []

    if log_id:
        targets = [log_id]
    else:
        running = db.query(models.SyncLog).filter(models.SyncLog.status == "running").all()
        targets = [l.id for l in running]

    for lid in targets:
        ev = _stop_events.get(lid)
        if ev:
            ev.set()
        log = db.query(models.SyncLog).filter(models.SyncLog.id == lid).first()
        if log and log.status == "running":
            log.status = "failed"
            log.error_message = "Stopped by user"
            log.completed_at = now
            db.commit()
            stopped_ids.append(lid)
            manager.broadcast({
                "type": "sync_stopped",
                "log_id": lid,
                "provider": log.provider,
            })

    return {"stopped": stopped_ids}


from pydantic import BaseModel as _BM

class SSHSyncRequest(_BM):
    server_ids: list[int] | None = None
    ssh_group: str | None = None


def _run_ssh_sync(server_ids: list[int] | None, ssh_group: str | None, db_url: str) -> None:
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    engine = create_engine(db_url, pool_pre_ping=True)
    db = sessionmaker(bind=engine)()
    try:
        q = db.query(models.Server)
        if server_ids:
            q = q.filter(models.Server.id.in_(server_ids))
        elif ssh_group:
            q = q.filter(models.Server.ssh_group == ssh_group)
        servers = q.all()
        _ssh_fetch_ips(db, servers)
    finally:
        db.close()


@router.post("/ssh")
def trigger_ssh_sync(
    payload: SSHSyncRequest,
    background_tasks: BackgroundTasks,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("sync", "write"))],
) -> dict:
    """Trigger SSH-only sync for specific servers or a group."""
    background_tasks.add_task(_run_ssh_sync, payload.server_ids, payload.ssh_group, DATABASE_URL)
    count = len(payload.server_ids) if payload.server_ids else "group"
    return {"status": "started", "targets": count}


@router.get("/logs", response_model=list[schemas.SyncLogResponse])
def get_sync_logs(
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("sync", "read"))],
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
) -> list[models.SyncLog]:
    return (
        db.query(models.SyncLog)
        .order_by(models.SyncLog.started_at.desc())
        .limit(limit)
        .all()
    )
