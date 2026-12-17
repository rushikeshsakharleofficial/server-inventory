import json
from typing import Any
from .base import CloudProvider, ServerNotFoundError
from ..snapshots import SnapshotFetch, VmSnapshot, snapshot_failure

_GCP_CLOUD_PLATFORM_SCOPE = "https://www.googleapis.com/auth/cloud-platform"

STATUS_MAP = {
    "RUNNING": "running",
    "STOPPED": "stopped",
    "TERMINATED": "stopped",
    "STAGING": "pending",
    "PROVISIONING": "pending",
    "SUSPENDED": "stopped",
    "REPAIRING": "unknown",
}

_DISK_STATUS_MAP = {
    "READY": "running",
    "CREATING": "pending",
    "RESTORING": "pending",
    "DELETING": "terminated",
    "FAILED": "stopped",
}


def _gcp_zone_and_region(zone_key: str) -> tuple[str | None, str | None]:
    zone_name = zone_key.replace("zones/", "")
    region = zone_name.rsplit("-", 1)[0] if zone_name else None
    return zone_name, region


def _gcp_instance_os(inst) -> str:
    # ponytail: boot disk license URL's trailing segment (e.g. "ubuntu-2204-lts")
    # is available on the instance itself, zero extra API calls. Instances whose
    # disk was created from a snapshot (not an image) have no license here —
    # resolving that needs a disks.get call per instance, not worth it unless
    # this ever measurably matters for a real fleet.
    for disk in inst.disks:
        for license_url in disk.licenses:
            return license_url.rsplit("/", 1)[-1]
    return "unknown"


def _gcp_instance_ips(inst) -> tuple[str | None, str | None]:
    public_ip = None
    private_ip = None
    for iface in inst.network_interfaces:
        private_ip = iface.network_i_p
        for ac in iface.access_configs:
            if ac.nat_i_p:
                public_ip = ac.nat_i_p
    return public_ip, private_ip


class GCPProvider(CloudProvider):
    @property
    def provider_name(self) -> str:
        return "gcp"

    def _gcp_service_account_info(self) -> dict[str, Any]:
        sa = self.config.get("service_account_json")
        if not sa:
            return {}
        return json.loads(sa) if isinstance(sa, str) else sa

    def _gcp_project_id(self) -> str | None:
        return self._gcp_service_account_info().get("project_id") or self.config.get("project_id")

    def _gcp_credentials(self, service_account):
        sa_info = self._gcp_service_account_info()
        if not sa_info:
            return None
        return service_account.Credentials.from_service_account_info(
            sa_info,
            scopes=[_GCP_CLOUD_PLATFORM_SCOPE],
        )

    @staticmethod
    def _gcp_instance_dict(inst, zone_key: str, project_id) -> dict[str, Any]:
        public_ip, private_ip = _gcp_instance_ips(inst)
        zone_name, region = _gcp_zone_and_region(zone_key)
        machine_type = inst.machine_type.split("/")[-1] if inst.machine_type else None

        return {
            "cloud_id": str(inst.id),
            "name": inst.name,
            "provider": "gcp",
            "region": region,
            "zone": zone_name,
            "instance_type": machine_type,
            "status": STATUS_MAP.get(inst.status, "unknown"),
            "public_ip": public_ip,
            "private_ip": private_ip,
            "os": _gcp_instance_os(inst),
            "tags": dict(inst.labels) if inst.labels else {},
            "extra": {
                "project_id": project_id,
                "instance_name": inst.name,
                "creation_timestamp": inst.creation_timestamp,
            },
        }

    def fetch_servers(self) -> list[dict[str, Any]]:
        self.server_inventory_complete = False
        try:
            from google.cloud import compute_v1
            from google.oauth2 import service_account
        except ImportError:
            raise RuntimeError("google-cloud-compute not installed. Run: pip install google-cloud-compute")

        project_id = self._gcp_project_id()
        if not project_id:
            raise RuntimeError("GCP credential has no project_id")
        credentials = self._gcp_credentials(service_account)
        client = compute_v1.InstancesClient(credentials=credentials) if credentials else compute_v1.InstancesClient()

        servers = []
        request = compute_v1.AggregatedListInstancesRequest(project=project_id)
        for zone_key, response in client.aggregated_list(request=request):
            if not hasattr(response, "instances"):
                continue
            for inst in response.instances:
                servers.append(self._gcp_instance_dict(inst, zone_key, project_id))
        self.server_inventory_complete = True
        return servers

    def fetch_server(self, server):
        from google.cloud import compute_v1
        from google.oauth2 import service_account
        from google.api_core.exceptions import NotFound

        project = self._gcp_project_id()
        if not project or not server.get("zone"):
            raise ValueError("Missing project or zone")
        if (server.get("extra") or {}).get("project_id", project) != project:
            raise ValueError("Instance project does not match credential")
        client = compute_v1.InstancesClient(credentials=self._gcp_credentials(service_account))
        name = (server.get("extra") or {}).get("instance_name")
        try:
            if name:
                instance = client.get(project=project, zone=server["zone"], instance=name, timeout=30)
            else:
                matches = list(client.list(request={"project": project, "zone": server["zone"], "filter": f'id = "{int(server["cloud_id"])}"'}, timeout=30))
                if not matches:
                    raise ServerNotFoundError("Server no longer exists")
                if len(matches) != 1:
                    raise ValueError("Expected exactly one instance")
                instance = matches[0]
        except NotFound as exc:
            raise ServerNotFoundError("Server no longer exists") from exc
        if str(instance.id) != server["cloud_id"]:
            raise ValueError("Instance identity changed")
        return self._gcp_instance_dict(instance, f"zones/{server['zone']}", project)

    def fetch_server_snapshots(self, servers, stop_event, *, targeted=False):
        from google.cloud import compute_v1
        from google.oauth2 import service_account
        from urllib.parse import urlsplit

        if stop_event.is_set():
            return {}
        try:
            project = self._gcp_project_id()
            if not project:
                raise ValueError("Missing project")
            credentials = self._gcp_credentials(service_account)
            instances = compute_v1.InstancesClient(credentials=credentials)
            zonal_disks = compute_v1.DisksClient(credentials=credentials)
            regional_disks = compute_v1.RegionDisksClient(credentials=credentials)
            snapshots = compute_v1.SnapshotsClient(credentials=credentials)
        except Exception as exc:
            return {s["cloud_id"]: snapshot_failure(exc) for s in servers}
        results, disks = {}, {}
        for server in servers:
            if stop_event.is_set():
                break
            vm_id = server["cloud_id"]
            try:
                instance = instances.get(project=project, zone=server["zone"], instance=server["name"], timeout=30)
                if str(instance.id) != vm_id:
                    raise ValueError("Instance identity changed")
                attached = []
                for disk in instance.disks:
                    if not disk.source:
                        continue  # Local SSDs have no persistent disk or snapshot API.
                    parts = urlsplit(disk.source).path.strip("/").split("/")[-6:]
                    if len(parts) != 6 or parts[0] != "projects" or parts[1] != project or parts[4] != "disks":
                        raise ValueError("Unexpected disk identity")
                    if parts[2] == "zones":
                        resource = zonal_disks.get(project=project, zone=parts[3], disk=parts[5], timeout=30)
                    elif parts[2] == "regions":
                        resource = regional_disks.get(project=project, region=parts[3], disk=parts[5], timeout=30)
                    else:
                        raise ValueError("Unknown disk scope")
                    attached.append((str(resource.id), disk.source, disk.device_name))
                for disk_id, source, name in attached:
                    disks.setdefault(disk_id, []).append((vm_id, source, name))
                results[vm_id] = SnapshotFetch()
            except Exception as exc:
                results[vm_id] = snapshot_failure(exc)
        if not disks or stop_event.is_set():
            return results
        try:
            if targeted:
                records = snapshots.list(request={"project": project, "filter": " OR ".join(f'sourceDiskId = "{disk_id}"' for disk_id in disks)}, timeout=30)
            else:
                records = snapshots.list(project=project, timeout=30)
            for snap in records:
                if stop_event.is_set():
                    break
                for vm_id, source, name in disks.get(str(snap.source_disk_id), []):
                    if urlsplit(snap.source_disk).path != urlsplit(source).path:
                        continue
                    results[vm_id].items.append(VmSnapshot(
                        id=str(snap.id), name=snap.name or str(snap.id), kind="disk", status=snap.status or "unknown",
                        created_at=snap.creation_timestamp, size_gb=snap.disk_size_gb,
                        source_disk_id=source, source_disk_name=name,
                    ))
        except Exception as exc:
            results = {vm: snapshot_failure(exc) if r.state == "ready" else r for vm, r in results.items()}
        return results

    def fetch_databases(self) -> list[dict[str, Any]]:
        import requests

        sa = self._gcp_service_account_info()
        project_id = self._gcp_project_id()
        if not project_id:
            return []
        from google.oauth2 import service_account
        from google.auth.transport.requests import Request as GRequest

        creds = service_account.Credentials.from_service_account_info(
            sa, scopes=[_GCP_CLOUD_PLATFORM_SCOPE]
        )
        creds.refresh(GRequest())
        token = creds.token

        headers: dict[str, str | bytes] = {"Authorization": f"Bearer {token}"}
        url = f"https://sqladmin.googleapis.com/v1/projects/{project_id}/instances"
        resp = requests.get(url, headers=headers, timeout=30)
        if resp.status_code in (403, 404):  # optional service: not enabled or out of scope
            return []
        resp.raise_for_status()

        result = []
        status_map = {
            "RUNNABLE": "running",
            "SUSPENDED": "stopped",
            "PENDING_DELETE": "terminated",
            "PENDING_CREATE": "pending",
            "MAINTENANCE": "pending",
            "FAILED": "stopped",
        }
        for inst in resp.json().get("items", []):
            settings = inst.get("settings", {})
            ip_addrs = inst.get("ipAddresses", [])
            endpoint = next((a["ipAddress"] for a in ip_addrs if a.get("type") == "PRIMARY"), None)
            result.append({
                "cloud_id": inst["name"],
                "name": inst["name"],
                "provider": "gcp",
                "region": inst.get("region"),
                "engine": inst.get("databaseVersion", "").split("_")[0].lower(),
                "engine_version": inst.get("databaseVersion"),
                "status": status_map.get(inst.get("state", ""), "unknown"),
                "endpoint": endpoint,
                "port": None,
                "storage_gb": settings.get("dataDiskSizeGb"),
                "instance_type": settings.get("tier"),
                "tags": settings.get("userLabels", {}),
                "extra": {
                    "project": project_id,
                    "availability_type": settings.get("availabilityType"),
                },
            })
        return result

    def fetch_kubernetes(self) -> list[dict[str, Any]]:
        import requests

        sa = self._gcp_service_account_info()
        project_id = self._gcp_project_id()
        if not project_id:
            return []
        from google.oauth2 import service_account
        from google.auth.transport.requests import Request as GRequest

        creds = service_account.Credentials.from_service_account_info(
            sa, scopes=[_GCP_CLOUD_PLATFORM_SCOPE]
        )
        creds.refresh(GRequest())
        token = creds.token

        headers: dict[str, str | bytes] = {"Authorization": f"Bearer {token}"}
        url = f"https://container.googleapis.com/v1/projects/{project_id}/locations/-/clusters"
        resp = requests.get(url, headers=headers, timeout=30)
        if resp.status_code in (403, 404):  # optional service: not enabled or out of scope
            return []
        resp.raise_for_status()

        result = []
        status_map = {
            "RUNNING": "running",
            "PROVISIONING": "pending",
            "STOPPING": "pending",
            "ERROR": "stopped",
            "DEGRADED": "stopped",
            "RECONCILING": "pending",
        }
        for cluster in resp.json().get("clusters", []):
            node_count = sum(p.get("initialNodeCount", 0) for p in cluster.get("nodePools", []))
            result.append({
                "cloud_id": cluster.get("selfLink", cluster["name"]),
                "name": cluster["name"],
                "provider": "gcp",
                "region": cluster.get("location"),
                "version": cluster.get("currentMasterVersion"),
                "status": status_map.get(cluster.get("status", ""), "unknown"),
                "node_count": node_count or cluster.get("currentNodeCount"),
                "endpoint": cluster.get("endpoint"),
                "tags": cluster.get("resourceLabels", {}),
                "extra": {
                    "zone": cluster.get("zone"),
                    "network": cluster.get("network"),
                },
            })
        return result

    def _gcp_disk_credentials(self, service_account):
        sa_info = self._gcp_service_account_info()
        if not sa_info:
            return None
        return service_account.Credentials.from_service_account_info(
            sa_info,
            scopes=[_GCP_CLOUD_PLATFORM_SCOPE],
        )

    @staticmethod
    def _gcp_disk_dict(disk, zone_key: str) -> dict[str, Any]:
        zone_name, region = _gcp_zone_and_region(zone_key)

        raw_type = getattr(disk, "type_", None) or getattr(disk, "type", "")
        disk_type = raw_type.split("/")[-1] if raw_type else "standard"

        users = getattr(disk, "users", [])
        attachments = list(users) if users else []
        attachment = attachments[0].split("/")[-1] if attachments else None

        return {
            "cloud_id": str(disk.id) if hasattr(disk, "id") else disk.name,
            "name": disk.name,
            "provider": "gcp",
            "region": region,
            "size_gb": float(getattr(disk, "size_gb", 0)),
            "status": "running" if attachments else _DISK_STATUS_MAP.get(getattr(disk, "status", ""), "unknown"),
            "attachment": attachment,
            "volume_type": disk_type,
            "tags": dict(disk.labels) if getattr(disk, "labels", None) else {},
            "extra": {
                "zone": zone_name,
                "creation_timestamp": getattr(disk, "creation_timestamp", None),
                "disk_state": getattr(disk, "status", None),
                "last_attach_timestamp": getattr(disk, "last_attach_timestamp", None),
            },
        }

    def fetch_block_storages(self) -> list[dict[str, Any]]:
        try:
            from google.cloud import compute_v1
            from google.oauth2 import service_account
        except ImportError:
            return []

        project_id = self._gcp_project_id()
        if not project_id:
            return []
        credentials = self._gcp_disk_credentials(service_account)
        client = compute_v1.DisksClient(credentials=credentials) if credentials else compute_v1.DisksClient()

        result = []
        request = compute_v1.AggregatedListDisksRequest(project=project_id)
        for zone_key, response in client.aggregated_list(request=request):
            if not hasattr(response, "disks"):
                continue
            for disk in response.disks:
                result.append(self._gcp_disk_dict(disk, zone_key))

        return result
