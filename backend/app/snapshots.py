"""Provider-neutral VM snapshot inventory, stored in Server.extra."""
import logging
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

logger = logging.getLogger(__name__)


class VmSnapshot(BaseModel):
    id: str
    name: str
    kind: Literal["vm", "disk"]
    status: str = "unknown"
    created_at: datetime | None = None
    size_gb: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    source_disk_id: str | None = None
    source_disk_name: str | None = None

    @field_validator("created_at", mode="before")
    @classmethod
    def empty_date(cls, value):
        return value or None

    @field_validator("created_at")
    @classmethod
    def utc_date(cls, value):
        if value is not None:
            return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
        return value


class SnapshotFetch(BaseModel):
    state: Literal["ready", "unsupported", "error"] = "ready"
    items: list[VmSnapshot] = Field(default_factory=list)
    error: str | None = None


class SnapshotInventory(SnapshotFetch):
    state: Literal["not_synced", "ready", "unsupported", "error"] = "not_synced"
    source_credential_id: int
    last_synced: datetime | None = None
    last_attempted_at: datetime | None = None


def snapshot_failure(exc: Exception | None = None) -> SnapshotFetch:
    # Provider exceptions can contain signed URLs, credentials, or response bodies.
    status = getattr(getattr(exc, "response", None), "status_code", None) or getattr(exc, "status_code", None)
    if exc is not None:
        logger.warning("Snapshot fetch failed: %s (http %s)", type(exc).__name__, status)  # type/status only: messages can hold secrets
    message = "Permission denied while reading snapshots." if status in (401, 403) else "Could not retrieve snapshots; check provider access and retry cloud sync."
    return SnapshotFetch(state="error", error=message)


def preserve_snapshot_inventory(extra: dict, previous_extra: dict, credential_id: int) -> dict:
    previous = previous_extra.get("snapshot_inventory")
    if not isinstance(previous, dict) or previous.get("source_credential_id") != credential_id:
        previous = SnapshotInventory(source_credential_id=credential_id).model_dump(mode="json")
    return {**extra, "snapshot_inventory": previous}


def merge_snapshot_inventory(
    previous: dict | None, fetched: SnapshotFetch, credential_id: int,
    attempted_at: datetime, *, completed_at: datetime | None = None,
) -> dict[str, Any]:
    old = previous if isinstance(previous, dict) and previous.get("source_credential_id") == credential_id else None
    if old and old.get("last_attempted_at") and datetime.fromisoformat(old["last_attempted_at"]) > attempted_at:
        return old  # A newer concurrent sync already published its result.
    if fetched.state == "error":
        return {**(old or SnapshotInventory(source_credential_id=credential_id).model_dump(mode="json")),
                "state": "error", "error": fetched.error, "last_attempted_at": attempted_at.isoformat()}
    unique = {(s.id, s.source_disk_id): s for s in fetched.items}
    items = sorted(unique.values(), key=lambda s: (s.created_at or datetime.min.replace(tzinfo=timezone.utc), s.id), reverse=True)
    return SnapshotInventory(
        state=fetched.state, items=items, source_credential_id=credential_id,
        error=fetched.error,
        last_synced=(completed_at or attempted_at) if fetched.state == "ready" else None,
        last_attempted_at=attempted_at,
    ).model_dump(mode="json")
