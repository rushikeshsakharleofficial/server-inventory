from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

from .base import CloudProvider, server_response

_BASE = "https://core.hivelocity.net/api/v2"

_POWER_STATUS_MAP: dict[str, str] = {
    "ON":  "running",
    "OFF": "stopped",
}


class HivelocityProvider(CloudProvider):
    @property
    def provider_name(self) -> str:
        return "hivelocity"

    def _headers(self) -> dict[str, str]:
        return {
            "X-API-KEY": self.config["api_key"],
            "Accept": "application/json",
        }

    @staticmethod
    def _device_to_server(dev, os_name) -> dict[str, Any]:
        location = dev.get("location") or {}
        billing  = dev.get("billingInfo") or {}
        device_id = int(dev["deviceId"])

        # primaryIp can be IPv4 or IPv6; ipmiAddress is the out-of-band mgmt IP
        public_ip  = dev.get("primaryIp")
        private_ip = dev.get("ipmiAddress")  # OOB/IPMI, not a LAN private IP

        return {
            "cloud_id":      str(device_id),
            "name":          dev.get("hostname") or dev.get("name", ""),
            "provider":      "hivelocity",
            "region":        location.get("facility"),
            "zone":          location.get("position"),
            "instance_type": dev.get("deviceType"),
            "status":        _POWER_STATUS_MAP.get(dev.get("powerStatus", ""), "unknown"),
            "public_ip":     public_ip,
            "private_ip":    private_ip,
            "vcpu":          None,
            "memory_gb":     None,
            "storage_gb":    None,
            "os":            os_name,
            "datacenter":    location.get("facility_title") or location.get("facility"),
            "hostname":      dev.get("hostname"),
            "tags":          {},
            "extra": {
                "device_type_group": dev.get("deviceTypeGroup"),
                "product_id":        dev.get("productId"),
                "power_status":      dev.get("powerStatus"),
                "sps_status":        dev.get("spsStatus"),
                "billing_period":    billing.get("period"),
                "billing_price":     billing.get("price"),
                "ipmi_enabled":      dev.get("ipmiEnabled"),
                "created_date":      dev.get("createdDate"),
                "is_managed":        dev.get("isManaged"),
                "service_plan":      dev.get("servicePlan"),
            },
        }

    def fetch_server(self, server):
        import requests

        resp = requests.get(f"{_BASE}/device/{int(server['cloud_id'])}", headers=self._headers(), timeout=30)
        dev = server_response(resp)
        return self._device_to_server(dev, dev.get("currentApp") or dev.get("currentAppOption"))

    def fetch_servers(self) -> list[dict[str, Any]]:
        self.server_inventory_complete = False
        import requests

        resp = requests.get(
            f"{_BASE}/device/",
            headers=self._headers(),
            timeout=30,
        )
        resp.raise_for_status()
        devices: list[dict[str, Any]] = resp.json()
        if not isinstance(devices, list):
            raise ValueError("Invalid device inventory response")

        def fetch_os(device_id: int) -> str | None:
            # Hivelocity's /device/{id} response has no os/operatingSystem/osName field —
            # closest available hint is currentApp (the provisioned OS template, when set).
            try:
                r = requests.get(f"{_BASE}/device/{device_id}", headers=self._headers(), timeout=10)
                if r.status_code == 200:
                    d = r.json()
                    return d.get("currentApp") or d.get("currentAppOption")
            except Exception:
                pass
            return None

        # Fetch OS for all devices in parallel (max 8 concurrent)
        os_map: dict[int, str | None] = {}
        with ThreadPoolExecutor(max_workers=8) as pool:
            futs = {pool.submit(fetch_os, int(dev["deviceId"])): int(dev["deviceId"]) for dev in devices}
            for fut in as_completed(futs, timeout=60):
                os_map[futs[fut]] = fut.result()

        self.server_inventory_complete = True
        return [self._device_to_server(dev, os_map.get(int(dev["deviceId"]))) for dev in devices]
