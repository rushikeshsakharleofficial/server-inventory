from typing import Any
from .base import CloudProvider, server_response
from ..snapshots import SnapshotFetch, VmSnapshot, snapshot_failure

STATUS_MAP = {
    "active": "running",
    "off": "stopped",
    "archive": "stopped",
    "new": "pending",
}


class DigitalOceanProvider(CloudProvider):
    @property
    def provider_name(self) -> str:
        return "digitalocean"

    @staticmethod
    def _droplet_to_server(droplet) -> dict[str, Any]:
        public_ip = None
        private_ip = None
        for net in droplet.get("networks", {}).get("v4", []):
            if net["type"] == "public":
                public_ip = net["ip_address"]
            elif net["type"] == "private":
                private_ip = net["ip_address"]

        size = droplet.get("size", {})
        return {
            "cloud_id": str(droplet["id"]),
            "name": droplet["name"],
            "provider": "digitalocean",
            "region": droplet.get("region", {}).get("slug"),
            "instance_type": droplet.get("size_slug"),
            "status": STATUS_MAP.get(droplet.get("status", ""), "unknown"),
            "public_ip": public_ip,
            "private_ip": private_ip,
            "vcpu": size.get("vcpus"),
            "memory_gb": round(size["memory"] / 1024, 1) if size.get("memory") else None,
            "storage_gb": size.get("disk"),
            "os": droplet.get("image", {}).get("slug", ""),
            "tags": {tag: tag for tag in droplet.get("tags", [])},
            "extra": {
                "droplet_id": droplet["id"],
                "created_at": droplet.get("created_at"),
                "features": droplet.get("features", []),
                "volume_ids": droplet.get("volume_ids", []),
            },
        }

    def fetch_servers(self) -> list[dict[str, Any]]:
        import requests

        self.server_inventory_complete = False
        expected = None
        token = self.config["api_token"]
        headers: dict[str, str | bytes] = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

        servers = []
        url = "https://api.digitalocean.com/v2/droplets"
        params: dict[str, Any] = {"per_page": 200}

        while url:
            resp = requests.get(url, headers=headers, params=params, timeout=30)
            resp.raise_for_status()
            data = resp.json()

            if expected is None:
                expected = (data.get("meta") or {}).get("total")
            for droplet in data["droplets"]:
                servers.append(self._droplet_to_server(droplet))

            next_url = data.get("links", {}).get("pages", {}).get("next")
            url = next_url
            params = {}

        self.server_inventory_complete = expected is not None and len(servers) == expected
        return servers

    def fetch_server(self, server):
        import requests

        resp = requests.get(
            f"https://api.digitalocean.com/v2/droplets/{int(server['cloud_id'])}",
            headers={"Authorization": f"Bearer {self.config['api_token']}"}, timeout=30,
        )
        return self._droplet_to_server(server_response(resp)["droplet"])

    def fetch_server_snapshots(self, servers, stop_event, *, targeted=False):
        import requests

        if stop_event.is_set():
            return {}
        results = {s["cloud_id"]: SnapshotFetch() for s in servers}
        try:
            headers = {"Authorization": f"Bearer {self.config['api_token']}"}

            def entries(resource, path=None):
                url = f"https://api.digitalocean.com/v2/{path or resource}"
                params = {"per_page": 200}
                while url and not stop_event.is_set():
                    resp = requests.get(url, headers=headers, params=params, timeout=30)
                    resp.raise_for_status()
                    data = resp.json()
                    yield from data[resource]
                    url = data.get("links", {}).get("pages", {}).get("next")
                    params = {}
                    if url and not url.startswith("https://api.digitalocean.com/v2/"):
                        raise ValueError("Unexpected snapshot pagination URL")

            if targeted:
                from urllib.parse import quote

                for server in servers:
                    vm_id = server["cloud_id"]
                    for snap in entries("snapshots", f"droplets/{int(vm_id)}/snapshots"):
                        results[vm_id].items.append(VmSnapshot(
                            id=str(snap["id"]), name=snap.get("name") or str(snap["id"]), kind="vm",
                            status="available", created_at=snap.get("created_at"), size_gb=snap.get("size_gigabytes"),
                        ))
                    extra = server.get("extra") or {}
                    if "volume_ids" not in extra:
                        extra = self.fetch_server(server)["extra"]
                    for volume_id in extra["volume_ids"]:
                        for snap in entries("snapshots", f"volumes/{quote(volume_id, safe='')}/snapshots"):
                            results[vm_id].items.append(VmSnapshot(
                                id=str(snap["id"]), name=snap.get("name") or str(snap["id"]), kind="disk",
                                status="available", created_at=snap.get("created_at"), size_gb=snap.get("size_gigabytes"),
                                source_disk_id=volume_id,
                            ))
                return results

            volumes = {}
            for snap in entries("snapshots"):
                resource_id = str(snap.get("resource_id"))
                if snap.get("resource_type") == "volume":
                    volumes.setdefault(resource_id, []).append(snap)
                elif resource_id in results and snap.get("resource_type") == "droplet":
                    results[resource_id].items.append(VmSnapshot(
                        id=str(snap["id"]), name=snap.get("name") or str(snap["id"]), kind="vm",
                        status="available", created_at=snap.get("created_at"), size_gb=snap.get("size_gigabytes"),
                    ))
            if volumes:
                for volume in entries("volumes"):
                    for vm in volume.get("droplet_ids", []):
                        if str(vm) not in results:
                            continue
                        for snap in volumes.get(volume["id"], []):
                            results[str(vm)].items.append(VmSnapshot(
                                id=str(snap["id"]), name=snap.get("name") or str(snap["id"]), kind="disk",
                                status="available", created_at=snap.get("created_at"), size_gb=snap.get("size_gigabytes"),
                                source_disk_id=volume["id"], source_disk_name=volume.get("name"),
                            ))
            return results
        except Exception as exc:
            return {vm: snapshot_failure(exc) for vm in results}

    def fetch_databases(self) -> list[dict[str, Any]]:
        import requests

        token = self.config["api_token"]
        headers: dict[str, str | bytes] = {"Authorization": f"Bearer {token}"}
        resp = requests.get(
            "https://api.digitalocean.com/v2/databases",
            headers=headers,
            params={"per_page": 200},
            timeout=30,
        )
        if resp.status_code in (403, 404):  # optional service: not enabled or out of scope
            return []
        resp.raise_for_status()
        result = []
        status_map = {
            "online": "running",
            "creating": "pending",
            "migrating": "pending",
            "forking": "pending",
            "resizing": "pending",
            "configuring_log_forwarder": "pending",
        }
        for db in resp.json().get("databases", []):
            conn = db.get("connection", {})
            result.append({
                "cloud_id": db["id"],
                "name": db["name"],
                "provider": "digitalocean",
                "region": db.get("region"),
                "engine": db.get("engine"),
                "engine_version": db.get("version"),
                "status": status_map.get(db.get("status", ""), "unknown"),
                "endpoint": conn.get("host"),
                "port": conn.get("port"),
                "storage_gb": db.get("storage_size_mib", 0) / 1024 if db.get("storage_size_mib") else None,
                "instance_type": db.get("size"),
                "tags": {t: t for t in db.get("tags", [])},
                "extra": {
                    "num_nodes": db.get("num_nodes"),
                    "db_names": db.get("db_names", []),
                },
            })
        return result

    def fetch_kubernetes(self) -> list[dict[str, Any]]:
        import requests

        token = self.config["api_token"]
        headers: dict[str, str | bytes] = {"Authorization": f"Bearer {token}"}
        resp = requests.get(
            "https://api.digitalocean.com/v2/kubernetes/clusters",
            headers=headers,
            params={"per_page": 200},
            timeout=30,
        )
        if resp.status_code in (403, 404):  # optional service: not enabled or out of scope
            return []
        resp.raise_for_status()
        result = []
        status_map = {
            "running": "running",
            "provisioning": "pending",
            "degraded": "stopped",
            "error": "stopped",
            "deleting": "terminated",
            "invalid": "stopped",
        }
        for cluster in resp.json().get("kubernetes_clusters", []):
            node_count = sum(p.get("count", 0) for p in cluster.get("node_pools", []))
            result.append({
                "cloud_id": cluster["id"],
                "name": cluster["name"],
                "provider": "digitalocean",
                "region": cluster.get("region"),
                "version": cluster.get("version"),
                "status": status_map.get(cluster.get("status", {}).get("state", ""), "unknown"),
                "node_count": node_count,
                "endpoint": cluster.get("endpoint"),
                "tags": {t: t for t in cluster.get("tags", [])},
                "extra": {
                    "auto_upgrade": cluster.get("auto_upgrade"),
                    "surge_upgrade": cluster.get("surge_upgrade"),
                },
            })
        return result

    @staticmethod
    def _do_volume_to_dict(vol: dict[str, Any]) -> dict[str, Any]:
        droplet_ids = vol.get("droplet_ids", [])
        attachment = str(droplet_ids[0]) if droplet_ids else None
        status = "in-use" if droplet_ids else "available"

        vol_region = vol.get("region")
        region_slug = None
        if isinstance(vol_region, dict):
            region_slug = vol_region.get("slug")
        elif isinstance(vol_region, str):
            region_slug = vol_region

        return {
            "cloud_id": vol["id"],
            "name": vol["name"],
            "provider": "digitalocean",
            "region": region_slug,
            "size_gb": float(vol.get("size_gigabytes", 0)),
            "status": status,
            "attachment": attachment,
            "volume_type": vol.get("filesystem_type") or "standard",
            "tags": {tag: tag for tag in vol.get("tags", [])},
            "extra": {
                "description": vol.get("description"),
                "created_at": vol.get("created_at"),
                "filesystem_label": vol.get("filesystem_label"),
            },
        }

    def fetch_block_storages(self) -> list[dict[str, Any]]:
        import requests

        token = self.config["api_token"]
        headers: dict[str, str | bytes] = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

        result = []
        url = "https://api.digitalocean.com/v2/volumes"
        params: dict[str, Any] = {"per_page": 200}

        while url:
            resp = requests.get(url, headers=headers, params=params, timeout=30)
            if resp.status_code in (403, 404):  # optional service: not enabled or out of scope
                break
            resp.raise_for_status()
            data = resp.json()

            for vol in data.get("volumes", []):
                result.append(self._do_volume_to_dict(vol))

            next_url = data.get("links", {}).get("pages", {}).get("next")
            url = next_url
            params = {}

        return result
