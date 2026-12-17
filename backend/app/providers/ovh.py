import concurrent.futures
import re
import urllib.parse
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor, as_completed
from typing import Any, cast

from .base import CloudProvider, ServerNotFoundError
from ..snapshots import SnapshotFetch, VmSnapshot, snapshot_failure

# Type alias used inside nested functions (must be module-level for mypy)
_ServerDict = dict[str, Any]

# Dedicated server states ("ok" = normal operation — most common state)
DEDICATED_STATUS = {
    'ok':                'running',
    'active':            'running',
    'poweron':           'running',
    'hacked':            'stopped',
    'hackedBlocked':     'stopped',
    'locked':            'stopped',
    'disabled':          'stopped',
    'toDelete':          'terminated',
    'installing':        'pending',
    'upgradeRequested':  'pending',
    'maintenance':       'pending',
    'unknown':           'unknown',
}

VPS_STATUS = {
    'running':     'running',
    'stopped':     'stopped',
    'maintenance': 'pending',
    'installing':  'pending',
    'unknown':     'unknown',
}

CLOUD_STATUS = {
    'ACTIVE':        'running',
    'SHUTOFF':       'stopped',
    'SUSPENDED':     'stopped',
    'SHELVED':       'stopped',
    'BUILD':         'pending',
    'REBUILD':       'pending',
    'MIGRATING':     'pending',
    'RESCUE':        'pending',
    'ERROR':         'stopped',
    'DELETED':       'terminated',
    'SOFT_DELETED':  'terminated',
    'UNKNOWN':       'unknown',
}


_OVH_OS_MAP: dict[str, str | Callable[["re.Match[str]"], str]] = {
    # Ubuntu
    r'ubuntu(2404|24\.04)': 'Ubuntu 24.04 LTS',
    r'ubuntu(2204|22\.04)': 'Ubuntu 22.04 LTS',
    r'ubuntu(2004|20\.04)': 'Ubuntu 20.04 LTS',
    r'ubuntu(1804|18\.04)': 'Ubuntu 18.04 LTS',
    # Debian
    r'debian12':   'Debian 12 (Bookworm)',
    r'debian11':   'Debian 11 (Bullseye)',
    r'debian10':   'Debian 10 (Buster)',
    r'debian9':    'Debian 9 (Stretch)',
    # AlmaLinux
    r'almalinux9': 'AlmaLinux 9',
    r'almalinux8': 'AlmaLinux 8',
    # Rocky
    r'rocky(linux)?9': 'Rocky Linux 9',
    r'rocky(linux)?8': 'Rocky Linux 8',
    # CentOS
    r'centos-?stream9': 'CentOS Stream 9',
    r'centos-?stream8': 'CentOS Stream 8',
    r'centos7':    'CentOS 7',
    # Windows
    r'win2022':    'Windows Server 2022',
    r'win2019':    'Windows Server 2019',
    r'win2016':    'Windows Server 2016',
    # Fedora
    r'fedora(\d+)': lambda m: f'Fedora {m.group(1)}',
    # Arch
    r'archlinux':  'Arch Linux',
    # FreeBSD
    r'freebsd(\d+)': lambda m: f'FreeBSD {m.group(1)}',
}


def _prettify_os(raw: str | None) -> str | None:
    """Convert OVH OS template codes to human-readable names."""
    if not raw:
        return None
    low = raw.lower()
    for pattern, result in _OVH_OS_MAP.items():
        m = re.search(pattern, low)
        if m:
            return str(result(m)) if callable(result) else result
    # Fall back to cleaned-up version of raw string
    cleaned = re.sub(r'[-_](server|64|32|server_64|server_32)$', '', raw, flags=re.I)
    cleaned = re.sub(r'[-_]', ' ', cleaned).title()
    return cleaned or raw


def _ovh_get_distribution(client, vps_name: str) -> str | None:
    """Fetch VPS distribution via the OVH SDK client, trying full FQDN then
    short ID. Returns None if the VPS plan doesn't expose distribution info."""
    short_name = vps_name.split('.')[0] if '.' in vps_name else vps_name
    for name_variant in [vps_name, short_name]:
        try:
            encoded = urllib.parse.quote(name_variant, safe='')
            data = client.get(f"/vps/{encoded}/distribution")
            if isinstance(data, dict):
                raw: str | None = data.get("name") or data.get("id")
                return raw
            if isinstance(data, str):
                return data
        except Exception:
            pass
    return None


def _clean_zone(zone: str | None) -> str | None:
    """Strip OVH verbose zone prefix: 'Region OpenStack: os-us-east-va-2' → 'us-east-va-2'"""
    if not zone:
        return zone
    if "OpenStack:" in zone:
        raw = zone.split(":")[-1].strip()
        # strip leading "os-" prefix
        return raw[3:] if raw.startswith("os-") else raw
    return zone


def _first_ipv4(ip_list: list[Any]) -> str | None:
    for ip in ip_list:
        val = ip.get("ip") if isinstance(ip, dict) else str(ip)
        if val and ":" not in val:
            return val
    return None


class OVHProvider(CloudProvider):
    @property
    def provider_name(self) -> str:
        return "ovh"

    def _ovh_connect(self):
        try:
            import ovh as ovh_sdk
        except ImportError:
            raise RuntimeError("ovh package not installed. Run: pip install ovh")

        _OVH_AUTH_MSG = (
            "OVH authentication failed. To fix:\n"
            "1. Create an app at https://eu.api.ovh.com/createApp/ → get application_key + application_secret\n"
            "2. Generate a consumer_key at https://eu.api.ovh.com/createToken/ with rights:\n"
            "   GET /me, GET /dedicated/server, GET /dedicated/server/*,\n"
            "   GET /vps, GET /vps/*, GET /cloud/project, GET /cloud/project/*\n"
            "3. Update this credential's endpoint to ovh-eu (not ovh-us)\n"
            "Then update the credential with all three new values."
        )
        try:
            client = ovh_sdk.Client(
                endpoint=self.config.get("endpoint", "ovh-eu"),
                application_key=self.config["application_key"],
                application_secret=self.config["application_secret"],
                consumer_key=self.config["consumer_key"],
                timeout=20,
            )
            # Validate credentials immediately — cheap call, catches bad keys early
            client.get("/me")
        except Exception as _auth_err:
            _msg = str(_auth_err).lower()
            if any(k in _msg for k in ("invalid", "unauthorized", "forbidden", "application key", "consumer key", "credentials")):
                raise RuntimeError(_OVH_AUTH_MSG) from _auth_err
            raise
        return client

    @staticmethod
    def _ovh_dedicated_status(state: str, power_state: str) -> str:
        # "ok" + powerState determines running vs stopped
        if state == "ok":
            return "running" if power_state == "poweron" else "stopped"
        return DEDICATED_STATUS.get(state, "unknown")

    def _ovh_dedicated_detect_os(self, client, name: str, s: dict) -> str | None:
        # OS: dedicated API rarely exposes 'os' directly; bootScript may encode it.
        # install/status persists templateName from the last completed install.
        raw_os = s.get("os") or s.get("bootScript") or None
        if raw_os:
            return raw_os
        try:
            install = client.get(f"/dedicated/server/{name}/install/status")
            return (install.get("templateName")
                    or install.get("template")
                    or (install.get("userMetadata") or {}).get("os"))
        except Exception:
            return None

    def _ovh_fetch_one_dedicated(self, client, name: str, errors: list[str], *, raise_missing=False) -> dict[str, Any] | None:
        try:
            s = self._get_primary_server(client, f"/dedicated/server/{name}")
            status = self._ovh_dedicated_status(s.get("state", "unknown"), s.get("powerState", ""))
            public_ip = s.get("ip")
            os_name = _prettify_os(self._ovh_dedicated_detect_os(client, name, s))

            return {
                "cloud_id":      name,
                "name":          s.get("name", name),
                "provider":      "ovh",
                "region":        s.get("region") or s.get("datacenter"),
                "instance_type": s.get("commercialRange") or s.get("rack"),
                "status":        status,
                "public_ip":     public_ip,
                "private_ip":    None,
                "os":            os_name,
                "tags":          {},
                "extra": {
                    "type":           "dedicated",
                    "datacenter":     s.get("datacenter"),
                    "support_level":  s.get("supportLevel"),
                    "availability_zone": s.get("availabilityZone"),
                    "link_speed_mbps":   s.get("linkSpeed"),
                },
            }
        except ServerNotFoundError:
            if raise_missing:
                raise
            errors.append(f"dedicated/{name}: server no longer exists")
            return None
        except Exception as e:
            errors.append(f"dedicated/{name}: {e}")
            return None

    def _ovh_fetch_dedicated_servers(self, client, errors: list[str]) -> list[dict[str, Any]]:
        servers: list[dict[str, Any]] = []
        try:
            names: list[str] = client.get("/dedicated/server")
            if not isinstance(names, list):
                raise ValueError("Invalid dedicated server inventory")
            with ThreadPoolExecutor(max_workers=8) as pool:
                for fut in as_completed(
                    {pool.submit(self._ovh_fetch_one_dedicated, client, n, errors): n for n in names}, timeout=120
                ):
                    r = fut.result()
                    if r:
                        servers.append(r)
        except Exception as e:
            errors.append(f"dedicated list: {e}")
        return servers

    @staticmethod
    def _ovh_vps_parse_ips(ips) -> tuple[str | None, str | None]:
        # IPs come back as plain strings on US endpoint
        public_ip  = _first_ipv4(ips if isinstance(ips, list) else [])
        private_ip = None
        for ip in (ips or []):
            val = ip.get("ip") if isinstance(ip, dict) else str(ip)
            if val and ":" not in val and val != public_ip:
                private_ip = val
                break
        return public_ip, private_ip

    def _ovh_vps_detect_os(self, client, vps_name: str) -> str | None:
        try:
            dist = client.get(f"/vps/{vps_name}/distribution")
            if isinstance(dist, dict):
                return dist.get("name") or dist.get("id")
            if isinstance(dist, str):
                return dist
            return None
        except Exception:
            # Some VPS plans only expose distribution under the short ID,
            # not the full FQDN tried above — retry with that variant.
            return _ovh_get_distribution(client, vps_name)

    def _ovh_fetch_one_vps(self, client, vps_name: str, errors: list[str], *, raise_missing=False) -> dict[str, Any] | None:
        try:
            v   = self._get_primary_server(client, f"/vps/{vps_name}")
            ips = client.get(f"/vps/{vps_name}/ips")
            public_ip, private_ip = self._ovh_vps_parse_ips(ips)

            # vcpu + memory at TOP LEVEL (not nested in model)
            vcpu   = v.get("vcore")
            ram_mb = v.get("memoryLimit")

            # model.name is the cleanest type label
            model = v.get("model") or {}
            if not isinstance(model, dict):
                model = {}
            instance_type = model.get("offer") or model.get("name")

            os_name = _prettify_os(self._ovh_vps_detect_os(client, vps_name))

            return {
                "cloud_id":      vps_name,
                "name":          v.get("displayName") or v.get("name", vps_name),
                "provider":      "ovh",
                "region":        _clean_zone(v.get("zone")),
                "instance_type": instance_type,
                "status":        VPS_STATUS.get(v.get("state", "unknown"), "unknown"),
                "public_ip":     public_ip,
                "private_ip":    private_ip,
                "vcpu":          vcpu,
                "memory_gb":     round(ram_mb / 1024, 1) if ram_mb else None,
                "storage_gb":    model.get("disk"),
                "os":            os_name,
                "tags":          {},
                "extra": {
                    "type":       "vps",
                    "offerType":  v.get("offerType"),
                    "model_ver":  model.get("version"),
                },
            }
        except ServerNotFoundError:
            if raise_missing:
                raise
            errors.append(f"vps/{vps_name}: server no longer exists")
            return None
        except Exception as e:
            errors.append(f"vps/{vps_name}: {e}")
            return None

    def _ovh_fetch_vps_servers(self, client, errors: list[str]) -> list[dict[str, Any]]:
        servers: list[dict[str, Any]] = []
        try:
            vps_names: list[str] = client.get("/vps")
            if not isinstance(vps_names, list):
                raise ValueError("Invalid VPS inventory")
            with ThreadPoolExecutor(max_workers=10) as pool:
                for fut in as_completed(
                    {pool.submit(self._ovh_fetch_one_vps, client, n, errors): n for n in vps_names}, timeout=180
                ):
                    r = fut.result()
                    if r:
                        servers.append(r)
        except Exception as e:
            errors.append(f"vps list: {e}")
        return servers

    @staticmethod
    def _ovh_cloud_instance_dict(
        inst: dict, project_id: str, images_by_id: dict[str, dict], flavors_by_id: dict[str, dict]
    ) -> dict[str, Any]:
        addrs      = inst.get("ipAddresses", [])
        public_ip  = next((a["ip"] for a in addrs if a.get("type") == "public"  and ":" not in a.get("ip", "")), None)
        private_ip = next((a["ip"] for a in addrs if a.get("type") == "private" and ":" not in a.get("ip", "")), None)
        # OVH's /cloud/project/{id}/instance only inlines flavor/image on some
        # accounts — others (confirmed live) return bare flavorId/imageId and
        # need a separate lookup, batched once per project below.
        flavor = inst.get("flavor") or flavors_by_id.get(inst.get("flavorId"), {})
        image  = inst.get("image")  or images_by_id.get(inst.get("imageId"), {})
        return {
            "cloud_id":      inst.get("id"),
            "name":          inst.get("name", inst.get("id", "")),
            "provider":      "ovh",
            "region":        inst.get("region"),
            "instance_type": flavor.get("name") or flavor.get("id"),
            "status":        CLOUD_STATUS.get(inst.get("status", "UNKNOWN"), "unknown"),
            "public_ip":     public_ip,
            "private_ip":    private_ip,
            "vcpu":          flavor.get("vcpus"),
            "memory_gb":     flavor.get("ram"),  # OVH Public Cloud flavor.ram is already in GB, not MB
            "storage_gb":    flavor.get("disk"),
            "os":            _prettify_os(image.get("name") or image.get("id")),
            "tags":          {},
            "extra":         {"type": "cloud", "project_id": project_id},
        }

    def _ovh_fetch_one_cloud_project(self, client, project_id: str, errors: list[str]) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        try:
            instances = client.get(f"/cloud/project/{project_id}/instance")
            if not isinstance(instances, list):
                raise ValueError("Invalid cloud instance inventory")
            if not instances:
                return results
            images_by_id: dict[str, dict] = {}
            flavors_by_id: dict[str, dict] = {}
            try:
                images_by_id = {img["id"]: img for img in client.get(f"/cloud/project/{project_id}/image") or []}
            except Exception:
                pass
            try:
                flavors_by_id = {f["id"]: f for f in client.get(f"/cloud/project/{project_id}/flavor") or []}
            except Exception:
                pass
            # The /image list omits deprecated/private images still in use by
            # existing instances (confirmed live) — fall back to a direct GET
            # per miss, not per instance, so this stays rare in practice.
            missing_image_ids = {
                iid for inst in instances
                if not inst.get("image") and (iid := inst.get("imageId")) and iid not in images_by_id
            }
            for iid in missing_image_ids:
                try:
                    images_by_id[iid] = client.get(f"/cloud/project/{project_id}/image/{iid}")
                except Exception:
                    pass
            for inst in instances:
                if inst.get("status") not in ("DELETED", "SOFT_DELETED"):
                    results.append(self._ovh_cloud_instance_dict(inst, project_id, images_by_id, flavors_by_id))
        except Exception as e:
            errors.append(f"cloud/{project_id}: {e}")
        return results

    def _ovh_fetch_cloud_instances(self, client, errors: list[str]) -> list[dict[str, Any]]:
        servers: list[dict[str, Any]] = []
        try:
            projects: list[str] = client.get("/cloud/project")
            if not isinstance(projects, list):
                raise ValueError("Invalid cloud project inventory")
            with ThreadPoolExecutor(max_workers=4) as cloud_pool:
                for fut in as_completed(  # type: ignore[assignment]
                    [cloud_pool.submit(self._ovh_fetch_one_cloud_project, client, pid, errors) for pid in projects],
                    timeout=60,
                ):
                    result_batch: list[dict[str, Any]] = fut.result()  # type: ignore[assignment]
                    servers.extend(result_batch)
        except Exception as e:
            errors.append(f"cloud list: {e}")
        return servers

    @staticmethod
    def _get_primary_server(client, path):
        import ovh

        try:
            return client.get(path)
        except ovh.ResourceNotFoundError as exc:
            raise ServerNotFoundError("Server no longer exists") from exc

    def fetch_server(self, server):
        from urllib.parse import quote

        client, errors = self._ovh_connect(), []
        cloud_id, extra = server["cloud_id"], server.get("extra") or {}
        kind = extra.get("type")
        if kind == "vps":
            result = self._ovh_fetch_one_vps(client, cloud_id, errors, raise_missing=True)
        elif kind == "dedicated":
            result = self._ovh_fetch_one_dedicated(client, cloud_id, errors, raise_missing=True)
        elif kind == "cloud" and extra.get("project_id"):
            project = extra["project_id"]
            inst = self._get_primary_server(client, f"/cloud/project/{quote(project, safe='')}/instance/{quote(cloud_id, safe='')}")
            if inst.get("status") in ("DELETED", "SOFT_DELETED"):
                raise ServerNotFoundError("Server no longer exists")
            images, flavors = {}, {}
            if inst.get("imageId") and not inst.get("image"):
                images[inst["imageId"]] = client.get(f"/cloud/project/{quote(project, safe='')}/image/{quote(inst['imageId'], safe='')}")
            if inst.get("flavorId") and not inst.get("flavor"):
                flavors[inst["flavorId"]] = client.get(f"/cloud/project/{quote(project, safe='')}/flavor/{quote(inst['flavorId'], safe='')}")
            result = self._ovh_cloud_instance_dict(inst, project, images, flavors)
        else:
            raise NotImplementedError("Unknown OVH resource type")
        if result is None:
            raise RuntimeError("Could not read OVH server")
        return result

    def fetch_server_snapshots(self, servers, stop_event, *, targeted=False):
        from urllib.parse import quote
        import ovh

        if stop_event.is_set():
            return {}
        try:
            client = self._ovh_connect()
        except Exception as exc:
            return {s["cloud_id"]: snapshot_failure(exc) for s in servers}
        results = {}
        for server in servers:
            if stop_event.is_set():
                break
            vm_id, extra = server["cloud_id"], server.get("extra") or {}
            kind = extra.get("type")
            if kind == "cloud":
                results[vm_id] = SnapshotFetch(state="unsupported", error="OVH Public Cloud snapshot listings do not expose their source VM IDs.")
                continue
            if kind != "vps":
                results[vm_id] = SnapshotFetch(state="unsupported")
                continue
            try:
                snap = client.get(f"/vps/{quote(vm_id, safe='')}/snapshot")
                results[vm_id] = SnapshotFetch(items=[VmSnapshot(
                    id=str(snap.get("id") or f"{vm_id}/snapshot"), name=snap.get("name") or "VPS snapshot", kind="vm",
                    created_at=snap.get("creationDate"), status=snap.get("status") or "unknown",
                )] if snap else [])
            except ovh.ResourceNotFoundError:
                results[vm_id] = SnapshotFetch()  # This singleton resource is absent when no VPS snapshot exists.
            except Exception as exc:
                results[vm_id] = snapshot_failure(exc)
        return results

    def fetch_servers(self) -> list[dict[str, Any]]:
        self.server_inventory_complete = False
        client = self._ovh_connect()

        errors: list[str] = []
        servers: list[dict[str, Any]] = []
        servers.extend(self._ovh_fetch_dedicated_servers(client, errors))
        servers.extend(self._ovh_fetch_vps_servers(client, errors))
        servers.extend(self._ovh_fetch_cloud_instances(client, errors))

        if not servers and errors:
            raise RuntimeError("; ".join(errors[:5]))
        self.warnings = errors[:5]

        self.server_inventory_complete = not errors
        return servers
