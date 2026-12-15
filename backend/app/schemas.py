from pydantic import BaseModel, Field, model_validator
from typing import Any, Generic, Literal, TypeVar
from datetime import datetime

T = TypeVar("T")

_MAX_PAGE_SIZE = 500
_DEFAULT_PAGE_SIZE = 50


class Page(BaseModel, Generic[T]):
    """Standard paginated response envelope."""
    total: int
    limit: int
    offset: int
    items: list[T]


class ServerBase(BaseModel):
    name: str
    provider: str
    region: str | None = None
    zone: str | None = None
    instance_type: str | None = None
    status: str = "unknown"
    public_ip: str | None = None
    private_ip: str | None = None
    vcpu: int | None = None
    memory_gb: float | None = None
    storage_gb: float | None = None
    os: str | None = None
    tags: dict[str, Any] = Field(default_factory=dict)
    extra: dict[str, Any] = Field(default_factory=dict)
    datacenter: str | None = None
    hostname: str | None = None
    notes: str | None = None


class ServerCreate(ServerBase):
    pass


class ServerIpAddressResponse(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    server_id: int
    address: str
    cidr: str | None = None
    ip_version: int | None = None
    interface_name: str | None = None
    mac_address: str | None = None
    scope: str | None = None
    is_primary: bool | None = False
    discovered_from_ip: str | None = None
    source: str | None = None
    first_seen_at: datetime | None = None
    last_seen_at: datetime | None = None


class ServerUpdate(BaseModel):
    name: str | None = None
    region: str | None = None
    status: str | None = None
    public_ip: str | None = None
    private_ip: str | None = None
    hostname: str | None = None
    datacenter: str | None = None
    notes: str | None = None
    tags: dict[str, Any] | None = None
    instance_type: str | None = None
    vcpu: int | None = None
    memory_gb: float | None = None
    storage_gb: float | None = None
    os: str | None = None


class ServerResponse(ServerBase):
    id: int
    cloud_id: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    last_synced: datetime | None = None
    ssh_info: dict[str, Any] | None = None
    ssh_credential_id: int | None = None
    ssh_group: str | None = None

    model_config = {"from_attributes": True}


class CredentialCreate(BaseModel):
    name: str
    provider: str
    cred_type: str = "login"
    config: dict[str, Any]


class CredentialUpdate(BaseModel):
    name: str | None = None
    cred_type: str | None = None
    config: dict[str, Any] | None = None


class CredentialResponse(BaseModel):
    id: int
    name: str
    provider: str
    is_active: bool
    cred_type: str = "login"
    config: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class SyncLogResponse(BaseModel):
    id: int
    provider: str | None = None
    credential_name: str | None = None
    status: str
    servers_added: int
    servers_updated: int
    error_message: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None

    model_config = {"from_attributes": True}


class UserCreate(BaseModel):
    username: str
    full_name: str | None = None
    password: str = Field(min_length=10)
    role: Literal["read", "write"] = "read"


class UserResponse(BaseModel):
    id: int
    username: str
    full_name: str | None = None
    role: str
    is_active: bool
    permissions: dict = {}
    group_ids: list[int] = []
    auth_source: str = "local"
    ldap_group_ids: list[int] = []
    created_at: datetime | None = None

    model_config = {"from_attributes": True}



class UserUpdate(BaseModel):
    full_name: str | None = None
    username: str | None = None
    auth_source: Literal["local", "ldap"] | None = None
    password: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


# ─── IAM / RBAC schemas ────────────────────────────────────────────────────────

class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: str | None = None
    permissions: dict = {}
    is_super_admin: bool = False


class GroupUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=64)
    description: str | None = None
    permissions: dict | None = None
    is_super_admin: bool | None = None


class GroupResponse(BaseModel):
    id: int
    name: str
    description: str | None = None
    permissions: dict = {}
    is_super_admin: bool = False
    member_count: int = 0
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class UserPermissionsUpdate(BaseModel):
    permissions: dict


class UserGroupsUpdate(BaseModel):
    group_ids: list[int]


class PermissionCatalog(BaseModel):
    features: list[str]
    actions: list[str]
    feature_actions: dict[str, list[str]]
    role_baseline: dict[str, dict[str, list[str]]]


# ─── Server groups ──────────────────────────────────────────────────────────────

class ServerGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: str | None = None


class ServerGroupUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=64)
    description: str | None = None


class ServerGroupResponse(BaseModel):
    id: int
    name: str
    description: str | None = None
    is_auto: bool = False
    server_count: int = 0
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class ServerMembersUpdate(BaseModel):
    server_ids: list[int]


class GroupAssignSSHRequest(BaseModel):
    ssh_credential_id: int | None = None
    ssh_group: str | None = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str
    role: str
    username: str


class LoginResponse(BaseModel):
    """Login endpoint response — covers both plain auth and MFA challenge."""
    # Normal auth (MFA disabled or already verified)
    access_token: str | None = None
    token_type: str = "bearer"
    role: str | None = None
    username: str | None = None
    full_name: str | None = None
    # MFA challenge (MFA enabled — access_token is None in this case)
    mfa_required: bool = False
    mfa_token: str | None = None


class SetupStatusResponse(BaseModel):
    requires_setup: bool


class InitialSetupRequest(BaseModel):
    username: str
    full_name: str | None = None
    password: str = Field(min_length=10)


class MfaStatusResponse(BaseModel):
    enabled: bool


class MfaSetupResponse(BaseModel):
    secret: str
    uri: str    # otpauth:// URI — pass to QR renderer on frontend


class MfaEnableRequest(BaseModel):
    code: str     # current TOTP code to prove the user enrolled the server-generated secret


class MfaDisableRequest(BaseModel):
    code: str     # current TOTP code to prove possession before disabling


class MfaVerifyRequest(BaseModel):
    mfa_token: str   # the short-lived challenge token from the login step
    code: str        # 6-digit TOTP code


class StatsResponse(BaseModel):
    total: int
    running: int
    stopped: int
    by_provider: dict[str, int]
    by_region: dict[str, int]
    by_status: dict[str, int]


class SSHCredentialCreate(BaseModel):
    name: str
    username: str
    auth_method: Literal["password", "key"] = "password"
    password: str | None = None
    private_key: str | None = None
    port: int = 22
    is_default: bool = False
    notes: str | None = None
    proxy_host:        str | None = None
    proxy_port:        int = 22
    proxy_username:    str | None = None
    proxy_auth_method: Literal["password", "key"] = "password"
    proxy_password:    str | None = None
    proxy_private_key: str | None = None


class SSHCredentialResponse(BaseModel):
    id: int
    name: str
    username: str
    auth_method: str
    password: str | None = None   # masked in endpoint
    private_key: str | None = None  # masked in endpoint
    port: int
    is_default: bool
    notes: str | None = None
    proxy_host:        str | None = None
    proxy_port:        int = 22
    proxy_username:    str | None = None
    proxy_auth_method: str = "password"
    proxy_password:    str | None = None   # masked in endpoint
    proxy_private_key: str | None = None   # masked in endpoint
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class SSHCredentialUpdate(BaseModel):
    name: str | None = None
    username: str | None = None
    auth_method: Literal["password", "key"] | None = None
    password: str | None = None
    private_key: str | None = None
    port: int | None = None
    is_default: bool | None = None
    notes: str | None = None
    proxy_host:        str | None = None
    proxy_port:        int | None = None
    proxy_username:    str | None = None
    proxy_auth_method: Literal["password", "key"] | None = None
    proxy_password:    str | None = None
    proxy_private_key: str | None = None


class CronJobCreate(BaseModel):
    name: str
    cron_expr: str
    provider: str | None = None
    is_active: bool = True


class CronJobUpdate(BaseModel):
    name: str | None = None
    cron_expr: str | None = None
    provider: str | None = None
    is_active: bool | None = None


class CronJobResponse(BaseModel):
    id: int
    name: str
    cron_expr: str
    provider: str | None = None
    is_active: bool
    last_run_at: datetime | None = None
    last_run_status: str | None = None
    next_run_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class DatabaseInstanceResponse(BaseModel):
    id: int
    cloud_id: str | None = None
    name: str
    provider: str
    region: str | None = None
    engine: str | None = None
    engine_version: str | None = None
    status: str
    endpoint: str | None = None
    port: int | None = None
    storage_gb: float | None = None
    instance_type: str | None = None
    tags: dict[str, Any] = Field(default_factory=dict)
    extra: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None
    last_synced: datetime | None = None

    model_config = {"from_attributes": True}


class KubernetesClusterResponse(BaseModel):
    id: int
    cloud_id: str | None = None
    name: str
    provider: str
    region: str | None = None
    version: str | None = None
    status: str
    node_count: int | None = None
    endpoint: str | None = None
    tags: dict[str, Any] = Field(default_factory=dict)
    extra: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None
    last_synced: datetime | None = None

    model_config = {"from_attributes": True}


class BlockStorageResponse(BaseModel):
    id: int
    cloud_id: str | None = None
    name: str
    provider: str
    region: str | None = None
    size_gb: float | None = None
    status: str
    attachment: str | None = None
    attached_server_id: int | None = None
    attached_server_name: str | None = None
    volume_type: str | None = None
    tags: dict[str, Any] = Field(default_factory=dict)
    extra: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None
    last_synced: datetime | None = None

    model_config = {"from_attributes": True}


class ObjectStorageUser(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    access: Literal["read", "write", "admin"] = "read"
    quota_gb: float | None = Field(default=None, ge=0)
    used_gb: float | None = Field(default=None, ge=0)

    model_config = {"from_attributes": True}


class ObjectStorageS3KeyIn(BaseModel):
    access_key: str = Field(min_length=1, max_length=255)
    secret_key: str = Field(min_length=1, max_length=1024)
    verify_tls: bool = True


class ObjectStorageBucket(BaseModel):
    name: str
    created: datetime | None = None

    model_config = {"from_attributes": True}


class ObjectStorageResponse(BaseModel):
    id: int
    cloud_id: str | None = None
    name: str
    provider: str
    region: str | None = None
    status: str
    endpoint: str | None = None
    tags: dict[str, Any] = Field(default_factory=dict)
    extra: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None
    last_synced: datetime | None = None
    user_count: int = 0
    bucket_count: int = 0

    model_config = {"from_attributes": True}


class DnsRecordResponse(BaseModel):
    id: int
    cloud_id: str | None = None
    name: str
    provider: str
    zone: str | None = None
    record_type: str | None = None
    content: str | None = None
    ttl: int | None = None
    proxied: bool | None = None
    status: str
    tags: dict[str, Any] = Field(default_factory=dict)
    extra: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None
    last_synced: datetime | None = None

    model_config = {"from_attributes": True}


class HostKeyTrustResponse(BaseModel):
    fingerprint: str
    key_type: str
    added: bool
    message: str = "Host key added to trusted hosts"


# ─── On-prem network discovery ──────────────────────────────────────────────────

class DiscoveryNetworkCreate(BaseModel):
    name: str
    cidr: str
    datacenter: str | None = None
    environment: str | None = None
    ssh_credential_id: int | None = None
    max_parallel: int = 32
    timeout_seconds: int = 8
    is_active: bool = True
    notes: str | None = None


class DiscoveryNetworkUpdate(BaseModel):
    name: str | None = None
    cidr: str | None = None
    datacenter: str | None = None
    environment: str | None = None
    ssh_credential_id: int | None = None
    max_parallel: int | None = None
    timeout_seconds: int | None = None
    is_active: bool | None = None
    notes: str | None = None


class DiscoveryNetworkResponse(BaseModel):
    id: int
    name: str
    cidr: str
    datacenter: str | None = None
    environment: str | None = None
    ssh_credential_id: int | None = None  # FK only — never the credential itself
    max_parallel: int = 32
    timeout_seconds: int = 8
    is_active: bool = True
    notes: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class DiscoveryJobResponse(BaseModel):
    id: int
    network_id: int | None = None
    cidr: str
    status: str
    total_ips: int = 0
    scanned_ips: int = 0
    reachable_ssh: int = 0
    authenticated: int = 0
    servers_added: int = 0
    servers_updated: int = 0
    duplicates_merged: int = 0
    failed: int = 0
    started_at: datetime | None = None
    completed_at: datetime | None = None
    error_message: str | None = None
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class DiscoveryResultResponse(BaseModel):
    id: int
    job_id: int
    ip: str
    port: int = 22
    status: str
    server_id: int | None = None
    identity_hash: str | None = None
    hostname: str | None = None
    error_message: str | None = None
    raw_summary: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


# ─── API Keys ───────────────────────────────────────────────────────────────────
# NOTE: no schema here ever includes token_hash or the raw token, except the
# one-time Create/Rotate response — never add token_hash to any Response type.

class ApiKeyCreate(BaseModel):
    # No scopes field — a key always gets exactly its creator's current
    # effective permissions, stamped at creation (routers/api_keys.py).
    name: str
    allowed_ips: list[str] | None = None
    expires_at: datetime | None = None


class ApiKeyUpdate(BaseModel):
    name: str | None = None
    allowed_ips: list[str] | None = None
    expires_at: datetime | None = None


class ApiKeyResponse(BaseModel):
    id: int
    name: str
    key_prefix: str
    scopes: dict[str, list[str]] = Field(default_factory=dict)
    allowed_ips: list[str] | None = None
    expires_at: datetime | None = None
    last_used_at: datetime | None = None
    last_used_ip: str | None = None
    is_active: bool
    revoked_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class ApiKeyCreateResponse(ApiKeyResponse):
    token: str  # shown once — caller must copy it now, it is never retrievable again


class ApiKeyRotateResponse(ApiKeyResponse):
    token: str  # shown once — same one-time-display rule as create


class ApiKeyAuditLogResponse(BaseModel):
    id: int
    api_key_id: int | None = None
    user_id: int | None = None
    request_id: str | None = None
    method: str
    path: str
    ip_address: str
    user_agent: str | None = None
    status_code: int | None = None
    decision: str
    denied_reason: str | None = None
    response_time_ms: int | None = None
    created_at: datetime | None = None


class ApiKeyEndpointUsageResponse(BaseModel):
    """One row per (method, path) — request counts across every key in scope
    (own keys, or fleet-wide with api_keys:manage_all), revoked keys included."""
    method: str
    path: str
    total: int
    allowed: int
    denied: int
    avg_response_time_ms: int | None = None
    last_used_at: datetime | None = None

    model_config = {"from_attributes": True}


class ApiKeyTimeseriesPointResponse(BaseModel):
    """One row per day — request counts across every key in scope, same
    scoping rules as ApiKeyEndpointUsageResponse. Feeds a line chart."""
    date: str  # YYYY-MM-DD
    total: int
    allowed: int
    denied: int
