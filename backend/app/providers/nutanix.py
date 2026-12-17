import ipaddress
import logging
from typing import Any
from .base import CloudProvider, server_response
from ..snapshots import SnapshotFetch, VmSnapshot, snapshot_failure

logger = logging.getLogger(__name__)
POWER_MAP = {"ON": "running", "OFF": "stopped"}
PAGE = 200
PAGE_WORKERS = 6  # Prism builds each page slowly (~3s); overlap them, but stay gentle on it


class NutanixProvider(CloudProvider):
    @property
    def provider_name(self) -> str:
        return "nutanix"

    def _conn(self) -> tuple[str, dict[str, Any]]:
        """Return (base_url, requests kwargs for auth/TLS)."""
        base = self.config["prism_url"].rstrip("/")
        if not base.startswith("https://"):
            # Basic auth must never travel in cleartext.
            raise ValueError("Nutanix prism_url must start with https://")
        verify = str(self.config.get("verify_ssl", "true")).lower() != "false"
        if not verify:
            import urllib3
            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        return base, {"auth": (self.config["username"], self.config["password"]), "verify": verify, "timeout": 30}

    def _bucket_count(self, base: str, kw: dict[str, Any], ext_id: str) -> int | None:
        """Bucket count from the Objects stats API (v4.0 has no bucket-list endpoint; names need S3)."""
        import requests
        from datetime import datetime, timedelta, timezone

        end = datetime.now(timezone.utc)
        try:
            r = requests.get(
                f"{base}/api/objects/v4.0/stats/object-stores/{ext_id}",
                params={"$startTime": (end - timedelta(hours=1)).isoformat(), "$endTime": end.isoformat(), "$select": "bucketCount"},
                **kw,
            )
            r.raise_for_status()
            series = ((r.json().get("data") or {}).get("bucketCount")) or []
            return int(series[-1]["value"]) if series else None
        except Exception:  # noqa: BLE001 - stats are best effort; the store row must still sync
            return None

    def fetch_object_storages(self) -> list[dict[str, Any]]:
        import requests

        base, kw = self._conn()
        out: list[dict[str, Any]] = []
        page = 0
        while True:
            resp = requests.get(
                f"{base}/api/objects/v4.0/config/object-stores",
                params={"$page": page, "$limit": 50},
                **kw,
            )
            if resp.status_code == 503:
                # shortcut: a 503 also hides a real Objects outage; upgrade by checking the PC's service list.
                return out  # Objects service not enabled on this Prism Central
            resp.raise_for_status()
            body = resp.json()
            rows = body.get("data") or []
            for o in rows:
                state = o.get("state") or ""
                out.append({
                    "cloud_id": o["extId"],
                    "name": o.get("name") or o["extId"],
                    "provider": "nutanix",
                    "region": None,  # v4.0 returns only the cluster UUID, not its name
                    "status": "running" if state == "OBJECT_STORE_AVAILABLE" else "failed" if "FAILED" in state else "pending",
                    "endpoint": o.get("domain") or None,
                    "tags": {},
                    "extra": {
                        "state": state,
                        "description": o.get("description"),
                        "cluster_uuid": o.get("clusterExtId"),
                        "deployment_version": o.get("deploymentVersion"),
                        "worker_nodes": o.get("numWorkerNodes"),
                        "created": o.get("creationTime"),
                        "bucket_count": self._bucket_count(base, kw, o["extId"]) if state == "OBJECT_STORE_AVAILABLE" else None,
                    },
                })
            page += 1
            total = (body.get("metadata") or {}).get("totalAvailableResults", len(out))
            if not rows or len(out) >= total:
                return out

    def _entities(self, kind: str, path: str):
        """Yield every v3 entity of *kind*; first page gives the total, the rest are fetched in parallel."""
        import requests
        from concurrent.futures import ThreadPoolExecutor

        base, kw = self._conn()

        def page(offset: int) -> dict:
            resp = requests.post(
                f"{base}/api/nutanix/v3/{path}/list",
                json={"kind": kind, "length": PAGE, "offset": offset},
                **kw,
            )
            resp.raise_for_status()
            return resp.json()

        first = page(0)
        rows = first["entities"]
        total = first["metadata"]["total_matches"]
        if not isinstance(rows, list) or not isinstance(total, int) or total < 0:
            raise ValueError("Invalid Nutanix inventory response")
        yield from rows
        received = len(rows)
        offsets = range(PAGE, total, PAGE)
        if offsets:
            with ThreadPoolExecutor(max_workers=PAGE_WORKERS) as ex:
                for data in ex.map(page, offsets):  # map keeps page order
                    rows = data["entities"]
                    if not isinstance(rows, list):
                        raise ValueError("Invalid Nutanix inventory page")
                    received += len(rows)
                    yield from rows
        if received != total:
            self.warnings.append("Nutanix inventory changed during pagination; deletion cleanup skipped")

    def fetch_block_storages(self) -> list[dict[str, Any]]:
        out = []
        for ent in self._entities("volume_group", "volume_groups"):
            meta, status = ent.get("metadata") or {}, ent.get("status") or {}
            res = status.get("resources") or {}
            size_mib = res.get("size_mib")
            att = res.get("attachment_list") or []
            vm = (att[0].get("vm_reference") or {}) if att else {}
            out.append({
                "cloud_id": meta["uuid"],
                "name": status.get("name") or meta["uuid"],
                "provider": "nutanix",
                "region": (status.get("cluster_reference") or {}).get("name"),
                "size_gb": round(size_mib / 1024, 1) if size_mib else None,
                "status": "running" if status.get("state") == "COMPLETE" else "pending",
                # VM uuid matches Server.cloud_id; IQN is the fallback for guest-attached (iSCSI) groups
                "attachment": (vm.get("uuid") or att[0].get("iscsi_initiator_name")) if att else None,
                "volume_type": res.get("usage_type"),
                "tags": meta.get("categories") or {},
                "extra": {
                    "iscsi_target": res.get("iscsi_target_name"),
                    "sharing_status": res.get("sharing_status"),
                    "attachments": len(att),
                    "iscsi_initiators": [a.get("iscsi_initiator_name") for a in att if a.get("iscsi_initiator_name")],
                },
            })
        out.extend(self._vm_disks())
        return out

    def _vm_disks(self) -> list[dict[str, Any]]:
        """One row per virtual disk of every VM (CD-ROMs skipped)."""
        out = []
        for ent in self._entities("vm", "vms"):
            meta, status = ent.get("metadata") or {}, ent.get("status") or {}
            res = status.get("resources") or {}
            vm_name = status.get("name") or meta["uuid"]
            for i, d in enumerate(res.get("disk_list") or []):
                props = d.get("device_properties") or {}
                if props.get("device_type") != "DISK":
                    continue
                mib = d.get("disk_size_mib")
                addr = props.get("disk_address") or {}
                bus = f"{(addr.get('adapter_type') or 'disk').lower()}.{addr.get('device_index', i)}"
                out.append({
                    "cloud_id": d.get("uuid") or f"{meta['uuid']}-{i}",
                    "name": f"{vm_name} / {bus}",
                    "provider": "nutanix",
                    "region": (status.get("cluster_reference") or {}).get("name"),
                    "size_gb": round(mib / 1024, 1) if mib else None,
                    "status": "running",
                    "attachment": meta["uuid"],
                    "volume_type": "vm-disk",
                    "tags": {},
                    "extra": {"vm_name": vm_name, "bus": bus, "storage_container": (d.get("storage_config") or {}).get("storage_container_reference", {}).get("name")},
                })
        return out

    def _cvms(self) -> list[dict[str, Any]]:
        """Controller VMs: v3 vms/list hides them, the groups API (what BOD counts) does not."""
        import requests
        base, kw = self._conn()
        out: list[dict[str, Any]] = []
        attrs = ["vm_name", "cluster", "cluster_name", "power_state", "ip_addresses", "num_vcpus", "memory_size_bytes"]
        offset = 0
        while True:
            r = requests.post(
                f"{base}/api/nutanix/v3/groups",
                json={"entity_type": "vm", "filter_criteria": "is_cvm==1", "group_member_count": PAGE,
                      "group_member_offset": offset, "group_member_attributes": [{"attribute": a} for a in attrs]},
                **kw,
            )
            r.raise_for_status()
            body = r.json()
            groups = body.get("group_results")
            if not isinstance(groups, list) or (not groups and body.get("filtered_entity_count") != 0):
                self.warnings.append("Controller VM inventory unavailable; deletion cleanup skipped")
                return out
            if not groups:
                return out
            g = groups[0]
            if "total_entity_count" not in g:
                self.warnings.append("Controller VM inventory incomplete; deletion cleanup skipped")
                return out
            rows = g.get("entity_results") or []
            for e in rows:
                d = {a["name"]: [v for x in a.get("values") or [] for v in x.get("values") or []] for a in e.get("data") or []}
                one = lambda k: (d.get(k) or [None])[0]
                ips = d.get("ip_addresses") or []
                mem = one("memory_size_bytes")
                out.append({
                    "cloud_id": e["entity_id"],
                    "name": one("vm_name") or e["entity_id"],
                    "provider": "nutanix",
                    "region": one("cluster_name"),
                    "instance_type": "CVM",
                    "status": POWER_MAP.get((one("power_state") or "").upper(), "unknown"),
                    "public_ip": None,
                    # 192.168.5.x is the internal CVM/hypervisor network, not a management address
                    "private_ip": next((i for i in ips if ipaddress.ip_address(i).is_private and not i.startswith("192.168.5.")), None),
                    "vcpu": int(one("num_vcpus")) if one("num_vcpus") else None,
                    "memory_gb": round(int(mem) / 1024**3, 1) if mem else None,
                    "storage_gb": None,
                    "os": None,
                    "tags": {},
                    "extra": {"cluster_uuid": one("cluster"), "is_cvm": True, "all_ips": ips},
                })
            offset += len(rows)
            if not rows or offset >= g.get("total_entity_count", 0):
                if offset < g.get("total_entity_count", 0):
                    self.warnings.append("Controller VM inventory incomplete; deletion cleanup skipped")
                return out

    def fetch_server(self, server):
        import requests
        from urllib.parse import quote

        if (server.get("extra") or {}).get("is_cvm"):
            raise NotImplementedError("Per-server cloud sync is unavailable for controller VMs")
        base, kw = self._conn()
        resp = requests.get(f"{base}/api/nutanix/v3/vms/{quote(server['cloud_id'], safe='')}", **kw)
        return self._vm_to_server(server_response(resp))

    def fetch_server_snapshots(self, servers, stop_event, *, targeted=False):
        results = {s["cloud_id"]: SnapshotFetch(state="unsupported" if (s.get("extra") or {}).get("is_cvm") else "ready") for s in servers}
        if stop_event.is_set() or not any(r.state == "ready" for r in results.values()):
            return results
        if targeted:
            return {s["cloud_id"]: self._vm_recovery_points(s, stop_event) for s in servers}
        warnings_before = len(self.warnings)
        try:
            for ent in self._entities("vm_recovery_point", "vm_recovery_points"):
                if stop_event.is_set():
                    break
                spec, status = ent.get("spec") or {}, ent.get("status") or {}
                resources = spec.get("resources") or {}
                vm_id = (resources.get("parent_vm_reference") or {}).get("uuid")
                if vm_id not in results or results[vm_id].state != "ready":
                    continue
                sid = ent["metadata"]["uuid"]
                results[vm_id].items.append(VmSnapshot(
                    id=sid, name=spec.get("name") or status.get("name") or sid, kind="vm",
                    status=status.get("state") or "unknown", created_at=(status.get("resources") or {}).get("creation_time"),
                ))
        except Exception as exc:
            results = {vm: snapshot_failure(exc) if r.state == "ready" else r for vm, r in results.items()}
        if len(self.warnings) != warnings_before:
            logger.warning("Nutanix recovery points rejected: %s", "; ".join(self.warnings[warnings_before:]))
            return {vm: snapshot_failure() if r.state == "ready" else r for vm, r in results.items()}
        return results

    def _vm_recovery_points(self, server, stop_event):
        import requests

        vm_id = server["cloud_id"]
        try:
            if "'" in vm_id:
                raise ValueError("Invalid VM identity")
            base, kw = self._conn()
            items, page, seen = [], 0, 0
            while not stop_event.is_set():
                resp = requests.get(
                    f"{base}/api/dataprotection/v4.0/config/recovery-points",
                    params={"$filter": f"vmRecoveryPoints/any(v:v/vmExtId eq '{vm_id}')", "$page": page, "$limit": 100},
                    **kw,
                )
                resp.raise_for_status()
                body = resp.json()
                rows = body["data"]
                if not isinstance(rows, list):
                    raise ValueError("Unexpected recovery-point response")
                for point in rows:
                    for vm_point in point.get("vmRecoveryPoints") or []:
                        if vm_point.get("vmExtId") == vm_id:
                            sid = vm_point.get("extId") or point["extId"]
                            items.append(VmSnapshot(
                                id=sid, name=point.get("name") or sid, kind="vm",
                                status=point.get("status") or "unknown", created_at=point.get("creationTime"),
                            ))
                seen += len(rows)
                total = (body.get("metadata") or {}).get("totalAvailableResults")
                if not rows or (total is not None and seen >= total) or (total is None and len(rows) < 100):
                    break
                page += 1
            return SnapshotFetch(items=items)
        except Exception as exc:
            return snapshot_failure(exc)

    @staticmethod
    def _vm_to_server(ent) -> dict[str, Any]:
        meta = ent.get("metadata") or {}
        status = ent.get("status") or {}
        res = status.get("resources") or {}
        ips = [
            ep["ip"]
            for nic in res.get("nic_list") or []
            for ep in nic.get("ip_endpoint_list") or []
            if ep.get("ip")
        ]
        private = next((i for i in ips if ipaddress.ip_address(i).is_private), None)
        public = next((i for i in ips if not ipaddress.ip_address(i).is_private), None)
        vcpu = (res.get("num_sockets") or 0) * (res.get("num_vcpus_per_socket") or 0)
        mem_mib = res.get("memory_size_mib")
        disk_mib = sum(
            d.get("disk_size_mib") or 0
            for d in res.get("disk_list") or []
            if (d.get("device_properties") or {}).get("device_type") == "DISK"
        )
        return {
            "cloud_id": meta["uuid"],
            "name": status.get("name") or meta["uuid"],
            "provider": "nutanix",
            "region": (status.get("cluster_reference") or {}).get("name"),
            "instance_type": None,
            "status": POWER_MAP.get(res.get("power_state", ""), "unknown"),
            "public_ip": public,
            "private_ip": private,
            "vcpu": vcpu or None,
            "memory_gb": round(mem_mib / 1024, 1) if mem_mib else None,
            "storage_gb": round(disk_mib / 1024, 1) if disk_mib else None,
            "os": None,
            "tags": meta.get("categories") or {},
            "extra": {
                "cluster_uuid": (status.get("cluster_reference") or {}).get("uuid"),
                "host": (res.get("host_reference") or {}).get("name"),
                "all_ips": ips,
                "nics": [
                    {
                        "mac": nic.get("mac_address"),
                        "ips": [ep["ip"] for ep in nic.get("ip_endpoint_list") or [] if ep.get("ip")],
                        "subnet": (nic.get("subnet_reference") or {}).get("name"),
                        "type": nic.get("nic_type"),
                        "connected": nic.get("is_connected"),
                    }
                    for nic in res.get("nic_list") or []
                ],
            },
        }

    def fetch_servers(self) -> list[dict[str, Any]]:
        self.server_inventory_complete = False
        servers: list[dict[str, Any]] = []
        for ent in self._entities("vm", "vms"):
            servers.append(self._vm_to_server(ent))

        servers.extend(self._cvms())
        self.server_inventory_complete = True
        return servers
