from abc import ABC, abstractmethod
from typing import Any
from threading import Event
from ..snapshots import SnapshotFetch


class ServerNotFoundError(LookupError):
    """The primary cloud server lookup definitively reported no such resource."""


def server_response(response):
    # Only primary server lookups may turn a 404 into inventory removal.
    if getattr(response, "status_code", None) == 404:
        raise ServerNotFoundError("Server no longer exists")
    response.raise_for_status()
    return response.json()


class CloudProvider(ABC):
    """Abstract base class for all cloud provider integrations."""

    def __init__(self, config: dict[str, Any]) -> None:
        self.config: dict[str, Any] = config
        self.warnings: list[str] = []  # partial failures a successful fetch still reports
        self.server_inventory_complete = False
        self.server_inventory_regions: tuple[str, ...] | None = None

    @abstractmethod
    def fetch_servers(self) -> list[dict[str, Any]]:
        """Fetch all compute servers/instances from the provider."""
        ...

    @property
    @abstractmethod
    def provider_name(self) -> str:
        """Return the canonical lowercase provider slug (e.g. 'aws')."""
        ...

    def fetch_databases(self) -> list[dict[str, Any]]:
        """Fetch managed database instances. Returns empty list if unsupported."""
        return []

    def fetch_server(self, server: dict) -> dict[str, Any]:
        """Fetch one cloud resource. Never fall back to an account inventory scan."""
        raise NotImplementedError("Per-server cloud sync is unavailable for this provider")

    def fetch_server_snapshots(self, servers: list[dict], stop_event: Event, *, targeted: bool = False) -> dict[str, SnapshotFetch]:
        """Complete per-VM results; unsupported is distinct from an empty inventory."""
        return {s["cloud_id"]: SnapshotFetch(state="unsupported") for s in servers if s.get("cloud_id")}

    def fetch_kubernetes(self) -> list[dict[str, Any]]:
        """Fetch Kubernetes clusters. Returns empty list if unsupported."""
        return []

    def fetch_block_storages(self) -> list[dict[str, Any]]:
        """Fetch block storage volumes. Returns empty list if unsupported."""
        return []

    def fetch_object_storages(self) -> list[dict[str, Any]]:
        """Fetch object stores (S3-style). Returns empty list if unsupported."""
        return []

    def fetch_domains(self) -> list[dict[str, Any]]:
        """Fetch DNS records. Returns empty list if unsupported."""
        return []

