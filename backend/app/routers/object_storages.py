from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import models, schemas
from ..auth import require_perm
from ..crypto import decrypt_str, encrypt_str
from ..database import DATABASE_URL, get_db
from .query_utils import escape_like
from .sync_utils import _sync_resources

router = APIRouter(prefix="/api/object-storages", tags=["object-storages"])


def _refresh_buckets(db: Session, store: models.ObjectStorage) -> None:
    """List buckets over S3 with the store's saved key and replace the cached list."""
    import boto3
    from botocore.config import Config

    key = db.get(models.ObjectStorageS3Key, store.id)
    if not key:
        raise ValueError("Set an S3 access key for this store first")
    if not store.endpoint:
        raise ValueError("Store has no endpoint")
    url = store.endpoint if "://" in store.endpoint else f"https://{store.endpoint}"
    s3 = boto3.client(
        "s3", endpoint_url=url, aws_access_key_id=key.access_key,
        aws_secret_access_key=decrypt_str(key.secret_enc), verify=key.verify_tls,
        region_name="us-east-1",  # Nutanix Objects ignores the region
        config=Config(connect_timeout=10, read_timeout=30, retries={"max_attempts": 1}),
    )
    found = s3.list_buckets().get("Buckets", [])
    db.query(models.ObjectStorageBucket).filter_by(store_id=store.id).delete()
    db.add_all(models.ObjectStorageBucket(store_id=store.id, name=b["Name"], created=b.get("CreationDate")) for b in found)
    db.commit()


def _sync_object_storages(provider_name: str | None, db_url: str) -> None:
    _sync_resources(provider_name, db_url, models.ObjectStorage, "fetch_object_storages")
    # Buckets need an S3 key, so only stores with a saved key are refreshed.
    from ..database import SessionLocal
    from ..event_log_utils import add_event_log

    with SessionLocal() as db:
        for key in db.query(models.ObjectStorageS3Key).all():
            store = db.get(models.ObjectStorage, key.store_id)
            if not store or (provider_name and store.provider != provider_name):
                continue
            try:
                _refresh_buckets(db, store)
            except Exception as e:  # noqa: BLE001
                db.rollback()
                add_event_log(db, source="sync", resource=store.name, event="bucket sync failed",
                              severity="error", status="open", message=f"{type(e).__name__}: {e}")
                db.commit()


@router.get("")
def list_object_storages(
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("object-storages", "read"))],
    provider: Annotated[str | None, Query()] = None,
    status: Annotated[str | None, Query()] = None,
    search: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=schemas._MAX_PAGE_SIZE)] = schemas._DEFAULT_PAGE_SIZE,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> schemas.Page[schemas.ObjectStorageResponse]:
    q = db.query(models.ObjectStorage)
    if provider:
        q = q.filter(models.ObjectStorage.provider == provider)
    if status:
        q = q.filter(models.ObjectStorage.status == status)
    if search:
        q = q.filter(models.ObjectStorage.name.ilike(f"%{escape_like(search)}%", escape="\\"))
    total = q.count()
    items = q.order_by(models.ObjectStorage.name).offset(offset).limit(limit).all()
    counts = dict(
        db.query(models.ObjectStorageUser.store_id, func.count())
        .filter(models.ObjectStorageUser.store_id.in_([i.id for i in items]))
        .group_by(models.ObjectStorageUser.store_id)
        .all()
    )
    bcounts = dict(
        db.query(models.ObjectStorageBucket.store_id, func.count())
        .filter(models.ObjectStorageBucket.store_id.in_([i.id for i in items]))
        .group_by(models.ObjectStorageBucket.store_id)
        .all()
    )
    out = [
        schemas.ObjectStorageResponse.model_validate(i).model_copy(
            update={"user_count": counts.get(i.id, 0), "bucket_count": bcounts.get(i.id, 0)}
        )
        for i in items
    ]
    return schemas.Page(total=total, limit=limit, offset=offset, items=out)


@router.post("/sync")
def sync_object_storages(
    background_tasks: BackgroundTasks,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("object-storages", "sync"))],
    provider: Annotated[str | None, Query()] = None,
) -> dict[str, str]:
    background_tasks.add_task(_sync_object_storages, provider, DATABASE_URL)
    return {"status": "sync started"}


def _store_or_404(db: Session, store_id: int) -> models.ObjectStorage:
    store = db.get(models.ObjectStorage, store_id)
    if not store:
        raise HTTPException(status_code=404, detail="Object store not found")
    return store


@router.get("/{store_id}/users")
def list_object_storage_users(
    store_id: int,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("object-storages", "read"))],
) -> list[schemas.ObjectStorageUser]:
    _store_or_404(db, store_id)
    return db.query(models.ObjectStorageUser).filter_by(store_id=store_id).order_by(models.ObjectStorageUser.username).all()


@router.put("/{store_id}/users")
def set_object_storage_users(
    store_id: int,
    users: list[schemas.ObjectStorageUser],
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("object-storages", "write"))],
) -> list[schemas.ObjectStorageUser]:
    """Replace the store's user list (access level + per-user quota)."""
    _store_or_404(db, store_id)
    if len({u.username for u in users}) != len(users):
        raise HTTPException(status_code=422, detail="Duplicate username")
    db.query(models.ObjectStorageUser).filter_by(store_id=store_id).delete()
    db.add_all(models.ObjectStorageUser(store_id=store_id, **u.model_dump()) for u in users)
    db.commit()
    return users


@router.get("/{store_id}/buckets")
def list_object_storage_buckets(
    store_id: int,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("object-storages", "read"))],
) -> dict:
    _store_or_404(db, store_id)
    rows = db.query(models.ObjectStorageBucket).filter_by(store_id=store_id).order_by(models.ObjectStorageBucket.name).all()
    has_key = db.get(models.ObjectStorageS3Key, store_id) is not None
    return {"has_key": has_key, "buckets": [schemas.ObjectStorageBucket.model_validate(r) for r in rows]}


@router.put("/{store_id}/s3-key")
def set_object_storage_s3_key(
    store_id: int,
    body: schemas.ObjectStorageS3KeyIn,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("object-storages", "write"))],
) -> dict[str, str]:
    _store_or_404(db, store_id)
    row = db.get(models.ObjectStorageS3Key, store_id) or models.ObjectStorageS3Key(store_id=store_id)
    row.access_key, row.secret_enc, row.verify_tls = body.access_key, encrypt_str(body.secret_key), body.verify_tls
    db.merge(row)
    db.commit()
    return {"status": "saved"}


@router.post("/{store_id}/buckets/refresh")
def refresh_object_storage_buckets(
    store_id: int,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[models.User, Depends(require_perm("object-storages", "sync"))],
) -> list[schemas.ObjectStorageBucket]:
    """List buckets over S3 with the stored key and replace the cached list."""
    store = _store_or_404(db, store_id)
    try:
        _refresh_buckets(db, store)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:  # noqa: BLE001 - surface provider/TLS/auth errors to the operator
        raise HTTPException(status_code=502, detail=f"S3 list buckets failed: {type(e).__name__}: {e}") from e
    return db.query(models.ObjectStorageBucket).filter_by(store_id=store_id).order_by(models.ObjectStorageBucket.name).all()
