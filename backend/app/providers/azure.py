from typing import Any
from .base import CloudProvider, ServerNotFoundError
from ..snapshots import SnapshotFetch, VmSnapshot, snapshot_failure

POWER_STATE_MAP = {
    "running": "running",
    "deallocated": "stopped",
    "stopped": "stopped",
    "starting": "pending",
    "deallocating": "stopped",
}


class AzureProvider(CloudProvider):
    @property
    def provider_name(self) -> str:
        return "azure"

    def _az_credential(self):
        from azure.identity import ClientSecretCredential

        return ClientSecretCredential(
            tenant_id=self.config["tenant_id"],
            client_id=self.config["client_id"],
            client_secret=self.config["client_secret"],
        )

    @staticmethod
    def _vm_power_status(compute, rg: str, vm_name: str) -> str:
        try:
            iv = compute.virtual_machines.instance_view(rg, vm_name)
            for s in iv.statuses:
                if s.code.startswith("PowerState/"):
                    power = s.code.split("/")[1]
                    return POWER_STATE_MAP.get(power, "unknown")
        except Exception:
            pass
        return "unknown"

    @staticmethod
    def _vm_ip_addresses(network, rg: str, vm) -> tuple[str | None, str | None]:
        public_ip = None
        private_ip = None
        try:
            if vm.network_profile and vm.network_profile.network_interfaces:
                nic_id = vm.network_profile.network_interfaces[0].id
                nic_name = nic_id.split("/")[-1]
                nic = network.network_interfaces.get(rg, nic_name)
                for ipc in nic.ip_configurations:
                    private_ip = ipc.private_ip_address
                    if ipc.public_ip_address:
                        pip_name = ipc.public_ip_address.id.split("/")[-1]
                        pip = network.public_ip_addresses.get(rg, pip_name)
                        public_ip = pip.ip_address
        except Exception:
            pass
        return public_ip, private_ip

    @staticmethod
    def _vm_os_type(vm) -> str:
        # image_reference (publisher/offer/sku) gives the actual distro/version,
        # e.g. "Canonical/0001-com-ubuntu-server-jammy/22_04-lts" — available on
        # the same VM object with no extra call; os_disk.os_type is a bare
        # windows/linux fallback for images with no reference (e.g. custom images).
        ref = vm.storage_profile.image_reference if vm.storage_profile else None
        if ref and (ref.offer or ref.sku):
            parts = [p for p in (ref.publisher, ref.offer, ref.sku) if p]
            return "/".join(parts)
        if vm.storage_profile and vm.storage_profile.os_disk and vm.storage_profile.os_disk.os_type:
            return vm.storage_profile.os_disk.os_type.lower()
        return "unknown"

    def _map_vm(self, compute, network, vm, subscription_id: str) -> dict[str, Any]:
        rg = vm.id.split("/")[4]
        status = self._vm_power_status(compute, rg, vm.name)
        public_ip, private_ip = self._vm_ip_addresses(network, rg, vm)

        return {
            "cloud_id": vm.id,
            "name": vm.name,
            "provider": "azure",
            "region": vm.location,
            "instance_type": vm.hardware_profile.vm_size if vm.hardware_profile else None,
            "status": status,
            "public_ip": public_ip,
            "private_ip": private_ip,
            "os": self._vm_os_type(vm),
            "tags": dict(vm.tags) if vm.tags else {},
            "extra": {
                "resource_group": rg,
                "subscription_id": subscription_id,
            },
        }

    def fetch_servers(self) -> list[dict[str, Any]]:
        self.server_inventory_complete = False
        try:
            from azure.mgmt.compute import ComputeManagementClient
            from azure.mgmt.network import NetworkManagementClient

            credential = self._az_credential()
        except ImportError:
            raise RuntimeError("azure-mgmt-compute and azure-identity not installed")

        subscription_id = self.config["subscription_id"]
        compute = ComputeManagementClient(credential, subscription_id)
        network = NetworkManagementClient(credential, subscription_id)

        self.server_inventory_complete = True
        return [
            self._map_vm(compute, network, vm, subscription_id)
            for vm in compute.virtual_machines.list_all()
        ]

    def fetch_server(self, server):
        from azure.mgmt.compute import ComputeManagementClient
        from azure.mgmt.network import NetworkManagementClient
        from azure.core.exceptions import ResourceNotFoundError

        parts = server["cloud_id"].strip("/").split("/")
        subscription = self.config["subscription_id"]
        if len(parts) != 8 or parts[1].lower() != subscription.lower():
            raise ValueError("Unexpected VM identity")
        credential = self._az_credential()
        limits = {"connection_timeout": 10, "read_timeout": 30, "retry_total": 2}
        compute = ComputeManagementClient(credential, subscription, **limits)
        network = NetworkManagementClient(credential, subscription, **limits)
        try:
            vm = compute.virtual_machines.get(parts[3], parts[7])
        except ResourceNotFoundError as exc:
            raise ServerNotFoundError("Server no longer exists") from exc
        return self._map_vm(compute, network, vm, subscription)

    def fetch_server_snapshots(self, servers, stop_event, *, targeted=False):
        from azure.mgmt.compute import ComputeManagementClient

        if stop_event.is_set():
            return {}
        try:
            compute = ComputeManagementClient(
                self._az_credential(), self.config["subscription_id"], connection_timeout=10, read_timeout=30, retry_total=2,
            )
        except Exception as exc:
            return {s["cloud_id"]: snapshot_failure(exc) for s in servers}
        results, disks = {}, {}
        for server in servers:
            if stop_event.is_set():
                break
            vm_id = server["cloud_id"]
            try:
                parts = vm_id.strip("/").split("/")
                if len(parts) != 8 or parts[1].lower() != self.config["subscription_id"].lower():
                    raise ValueError("Unexpected VM identity")
                vm = compute.virtual_machines.get(parts[3], parts[7])
                profile = vm.storage_profile
                attached = [profile.os_disk, *(profile.data_disks or [])] if profile else []
                managed_disks = []
                for disk in attached:
                    managed = getattr(disk, "managed_disk", None)
                    if managed and managed.id:
                        disk_parts = managed.id.strip("/").split("/")
                        if len(disk_parts) != 8 or disk_parts[1].lower() != self.config["subscription_id"].lower():
                            raise ValueError("Unexpected disk identity")
                        current = compute.disks.get(disk_parts[3], disk_parts[7])
                        if not current.unique_id:
                            raise ValueError("Missing unique disk identity")
                        managed_disks.append((managed.id, disk.name, current.unique_id))
                for disk_id, name, unique_id in managed_disks:
                    disks.setdefault(disk_id.lower(), []).append((vm_id, disk_id, name, unique_id))
                results[vm_id] = SnapshotFetch(state="ready" if managed_disks else "unsupported")
            except Exception as exc:
                results[vm_id] = snapshot_failure(exc)
        if not disks or stop_event.is_set():
            return results
        try:
            records = self._targeted_snapshots(disks, stop_event) if targeted else compute.snapshots.list()
            for snap in records:
                if stop_event.is_set():
                    break
                source = snap.creation_data.source_resource_id if snap.creation_data else None
                for vm_id, disk_id, name, unique_id in disks.get((source or "").lower(), []):
                    source_unique_id = getattr(snap.creation_data, "source_unique_id", None)
                    if not source_unique_id:
                        results[vm_id] = snapshot_failure()
                        continue
                    if source_unique_id != unique_id or results[vm_id].state != "ready":
                        continue
                    results[vm_id].items.append(VmSnapshot(
                        id=snap.id, name=snap.name or snap.id, kind="disk", status=snap.provisioning_state or "unknown",
                        created_at=snap.time_created, size_gb=snap.disk_size_gb, source_disk_id=disk_id, source_disk_name=name,
                    ))
        except Exception as exc:
            results = {vm: snapshot_failure(exc) if r.state == "ready" else r for vm, r in results.items()}
        return results

    def _targeted_snapshots(self, disks, stop_event):
        import json
        import requests
        from types import SimpleNamespace

        sources = ",".join(json.dumps(disk_id) for disk_id in disks)
        body = {
            "subscriptions": [self.config["subscription_id"]],
            "query": "Resources | where type =~ 'microsoft.compute/snapshots' "
                     f"| where tostring(properties.creationData.sourceResourceId) in~ ({sources}) | project id, name, properties",
            "options": {"$top": 1000, "resultFormat": "objectArray"},
        }
        headers = {"Authorization": f"Bearer {self._az_token()}"}
        while not stop_event.is_set():
            resp = requests.post(
                "https://management.azure.com/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01",
                json=body, headers=headers, timeout=30,
            )
            resp.raise_for_status()
            data = resp.json()
            for row in data["data"]:
                props = row.get("properties") or {}
                creation = props.get("creationData") or {}
                yield SimpleNamespace(
                    id=row["id"], name=row.get("name"), provisioning_state=props.get("provisioningState"),
                    creation_data=SimpleNamespace(source_resource_id=creation.get("sourceResourceId"), source_unique_id=creation.get("sourceUniqueId")),
                    time_created=props.get("timeCreated"), disk_size_gb=props.get("diskSizeGB"),
                )
            token = data.get("$skipToken")
            if not token:
                break
            body["options"]["$skipToken"] = token

    def _az_token(self) -> str:
        import requests

        tenant_id = self.config["tenant_id"]
        url = f"https://login.microsoftonline.com/{tenant_id}/oauth2/v2.0/token"
        data = {
            "grant_type": "client_credentials",
            "client_id": self.config["client_id"],
            "client_secret": self.config["client_secret"],
            "scope": "https://management.azure.com/.default",
        }
        resp = requests.post(url, data=data, timeout=15)
        resp.raise_for_status()
        return resp.json()["access_token"]

    def fetch_databases(self) -> list[dict[str, Any]]:
        import requests

        sub = self.config["subscription_id"]
        token = self._az_token()
        headers: dict[str, str | bytes] = {"Authorization": f"Bearer {token}"}
        result = []
        # PostgreSQL Flexible Servers and MySQL Flexible Servers
        for engine, api_path in [
            (
                "postgresql",
                f"https://management.azure.com/subscriptions/{sub}/providers/Microsoft.DBforPostgreSQL/flexibleServers?api-version=2022-12-01",
            ),
            (
                "mysql",
                f"https://management.azure.com/subscriptions/{sub}/providers/Microsoft.DBforMySQL/flexibleServers?api-version=2021-05-01",
            ),
        ]:
            resp = requests.get(api_path, headers=headers, timeout=30)
            if resp.status_code in (403, 404):  # optional service: not enabled or out of scope
                continue
            resp.raise_for_status()
            for srv in resp.json().get("value", []):
                props = srv.get("properties", {})
                state_map = {
                    "Ready": "running",
                    "Stopped": "stopped",
                    "Starting": "pending",
                    "Stopping": "pending",
                    "Updating": "pending",
                }
                result.append({
                    "cloud_id": srv["id"],
                    "name": srv["name"],
                    "provider": "azure",
                    "region": srv.get("location"),
                    "engine": engine,
                    "engine_version": props.get("version"),
                    "status": state_map.get(props.get("state", ""), "unknown"),
                    "endpoint": props.get("fullyQualifiedDomainName"),
                    "port": None,
                    "storage_gb": props.get("storage", {}).get("storageSizeGB"),
                    "instance_type": props.get("sku", {}).get("name") if "sku" in srv else None,
                    "tags": srv.get("tags", {}),
                    "extra": {
                        "resource_group": srv["id"].split("/")[4] if "/" in srv["id"] else "",
                    },
                })
        return result

    def fetch_kubernetes(self) -> list[dict[str, Any]]:
        import requests

        sub = self.config["subscription_id"]
        token = self._az_token()
        headers: dict[str, str | bytes] = {"Authorization": f"Bearer {token}"}
        url = f"https://management.azure.com/subscriptions/{sub}/providers/Microsoft.ContainerService/managedClusters?api-version=2023-08-01"
        resp = requests.get(url, headers=headers, timeout=30)
        if resp.status_code in (403, 404):  # optional service: not enabled or out of scope
            return []
        resp.raise_for_status()
        result = []
        for cluster in resp.json().get("value", []):
            props = cluster.get("properties", {})
            state_map = {
                "Succeeded": "running",
                "Creating": "pending",
                "Deleting": "terminated",
                "Failed": "stopped",
                "Updating": "pending",
            }
            node_count = sum(p.get("count", 0) for p in props.get("agentPoolProfiles", []))
            result.append({
                "cloud_id": cluster["id"],
                "name": cluster["name"],
                "provider": "azure",
                "region": cluster.get("location"),
                "version": props.get("kubernetesVersion"),
                "status": state_map.get(props.get("provisioningState", ""), "unknown"),
                "node_count": node_count,
                "endpoint": props.get("fqdn"),
                "tags": cluster.get("tags", {}),
                "extra": {
                    "resource_group": cluster["id"].split("/")[4] if "/" in cluster["id"] else "",
                },
            })
        return result

    _DISK_STATE_MAP = {
        "Attached": "running",
        "Unattached": "available",
        "Reserved": "available",
        "Frozen": "stopped",
    }

    @classmethod
    def _disk_status(cls, disk, attachment: str | None) -> str:
        if hasattr(disk, "disk_state") and disk.disk_state:
            return cls._DISK_STATE_MAP.get(disk.disk_state, "unknown")
        return "running" if attachment else "available"

    @staticmethod
    def _map_disk(disk) -> dict[str, Any]:
        sku_name = "standard"
        if hasattr(disk, "sku") and disk.sku:
            sku_name = getattr(disk.sku, "name", "standard")

        attachment = None
        if hasattr(disk, "managed_by") and disk.managed_by:
            attachment = disk.managed_by.split("/")[-1]

        tags = {}
        if hasattr(disk, "tags") and disk.tags:
            tags = dict(disk.tags)

        return {
            "cloud_id": disk.id,
            "name": disk.name,
            "provider": "azure",
            "region": disk.location,
            "size_gb": float(disk.disk_size_gb) if getattr(disk, "disk_size_gb", None) else 0.0,
            "status": AzureProvider._disk_status(disk, attachment),
            "attachment": attachment,
            "volume_type": sku_name,
            "tags": tags,
            "extra": {
                "resource_group": disk.id.split("/")[4] if "/" in disk.id else "",
                "time_created": str(getattr(disk, "time_created", "")),
                "disk_state": getattr(disk, "disk_state", None),
                "provisioning_state": getattr(disk, "provisioning_state", None),
            },
        }

    def fetch_block_storages(self) -> list[dict[str, Any]]:
        try:
            from azure.mgmt.compute import ComputeManagementClient

            credential = self._az_credential()
        except ImportError:
            return []

        subscription_id = self.config["subscription_id"]
        compute = ComputeManagementClient(credential, subscription_id)

        return [self._map_disk(disk) for disk in compute.disks.list()]
