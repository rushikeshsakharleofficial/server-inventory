from typing import Any
from .base import CloudProvider, ServerNotFoundError, server_response
from ..snapshots import SnapshotFetch, VmSnapshot, snapshot_failure

TOKEN_URL = "https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token"
API_BASE = "https://api.contabo.com/v1"

STATUS_MAP = {
    "running": "running",
    "stopped": "stopped",
    "installing": "pending",
    "uninstalled": "stopped",
    "restarting": "pending",
    "manual_provisioning": "pending",
    "resetting_password": "pending",
    "product_change": "pending",
    "error": "unknown",
    "unknown": "unknown",
}


class ContaboProvider(CloudProvider):
    @property
    def provider_name(self) -> str:
        return "contabo"

    def _access_token(self) -> str:
        import requests

        resp = requests.post(
            TOKEN_URL,
            data={
                "grant_type": "password",
                "client_id": self.config["client_id"],
                "client_secret": self.config["client_secret"],
                "username": self.config["username"],
                "password": self.config["password"],
            },
            timeout=15,
        )
        resp.raise_for_status()
        return resp.json()["access_token"]

    @staticmethod
    def _instance_to_server(inst) -> dict[str, Any]:
        ip_config = inst.get("ipConfig", {})
        v4 = ip_config.get("v4") or {}
        v6 = ip_config.get("v6") or {}
        ram_mb = inst.get("ramMb")
        return {
            "cloud_id": str(inst["instanceId"]),
            "name": inst.get("displayName") or inst.get("name") or str(inst["instanceId"]),
            "provider": "contabo",
            "region": inst.get("region") or inst.get("dataCenter"),
            "instance_type": inst.get("productId"),
            "status": STATUS_MAP.get(inst.get("status", ""), "unknown"),
            "public_ip": v4.get("ip"),
            "private_ip": None,
            "vcpu": inst.get("cpuCores"),
            "memory_gb": round(float(ram_mb) / 1024, 1) if ram_mb else None,
            "storage_gb": inst.get("diskMb", 0) / 1024 if inst.get("diskMb") else None,
            "os": inst.get("osType"),
            "tags": {},
            "extra": {
                "ipv6": v6.get("ip"),
                "data_center": inst.get("dataCenter"),
                "product_type": inst.get("productType"),
                "created_date": inst.get("createdDate"),
                "v_host_name": inst.get("vHostName"),
            },
        }

    def fetch_servers(self) -> list[dict[str, Any]]:
        import requests
        import uuid

        self.server_inventory_complete = False
        expected = None
        token = self._access_token()
        headers = {
            "Authorization": f"Bearer {token}",
            "x-request-id": str(uuid.uuid4()),
            "Content-Type": "application/json",
        }
        servers = []
        page = 1

        while True:
            resp = requests.get(
                f"{API_BASE}/compute/instances",
                headers=headers,
                params={"page": page, "size": 100},
                timeout=30,
            )
            resp.raise_for_status()
            data = resp.json()

            pagination = data.get("_pagination") or data.get("pagination") or {}
            if expected is None:
                expected = pagination.get("totalElements")
            for inst in data["data"]:
                servers.append(self._instance_to_server(inst))

            page_count = pagination.get("totalPages", 1)
            if page >= page_count:
                break
            page += 1

        self.server_inventory_complete = "totalPages" in pagination and expected is not None and len(servers) == expected
        return servers

    def fetch_server(self, server):
        import requests
        import uuid

        resp = requests.get(
            f"{API_BASE}/compute/instances/{int(server['cloud_id'])}",
            headers={"Authorization": f"Bearer {self._access_token()}", "x-request-id": str(uuid.uuid4())}, timeout=30,
        )
        rows = server_response(resp)["data"]
        if not rows:
            raise ServerNotFoundError("Server no longer exists")
        if len(rows) != 1:
            raise ValueError("Expected exactly one instance")
        return self._instance_to_server(rows[0])

    def fetch_server_snapshots(self, servers, stop_event, *, targeted=False):
        import requests
        import uuid

        if stop_event.is_set():
            return {}
        try:
            token = self._access_token()
        except Exception as exc:
            return {s["cloud_id"]: snapshot_failure(exc) for s in servers}
        results = {}
        for server in servers:
            if stop_event.is_set():
                break
            vm_id = server["cloud_id"]
            try:
                items, page = [], 1
                while not stop_event.is_set():
                    resp = requests.get(
                        f"{API_BASE}/compute/instances/{int(vm_id)}/snapshots",
                        headers={"Authorization": f"Bearer {token}", "x-request-id": str(uuid.uuid4())},
                        params={"page": page, "size": 100}, timeout=30,
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    for snap in data.get("data", []):
                        items.append(VmSnapshot(
                            id=str(snap["snapshotId"]), name=snap.get("name") or str(snap["snapshotId"]), kind="vm",
                            status=snap.get("status") or "unknown", created_at=snap.get("createdDate"),
                        ))
                    pagination = data.get("_pagination") or data.get("pagination") or {}
                    if page >= pagination.get("totalPages", 1):
                        break
                    page += 1
                results[vm_id] = SnapshotFetch(items=items)
            except Exception as exc:
                results[vm_id] = snapshot_failure(exc)
        return results
