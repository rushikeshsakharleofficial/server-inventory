/**
 * Thin fetch client around the FastAPI backend.
 * If VITE_API_URL is unset, browser builds derive the backend host from the current page host.
 */

function resolveApiBase(): string {
  const configured = (
    import.meta.env.VITE_API_URL as string | undefined
  )?.trim();
  // "origin" = same-origin API behind a reverse proxy (single tunnel port).
  if (configured === "origin" && globalThis.window !== undefined) {
    return globalThis.location.origin;
  }
  if (configured && configured !== "origin") {
    let end = configured.length;
    while (end > 0 && configured[end - 1] === "/") end--;
    return configured.slice(0, end);
  }
  if (globalThis.window !== undefined) {
    // ponytail: HTTPS pages need the API's own TLS-terminated port (8444),
    // not the plain-HTTP backend port (8001) — calling the latter from an
    // HTTPS origin fails as mixed content / connection-refused.
    const port = globalThis.location.protocol === "https:" ? 8444 : 8001;
    return `${globalThis.location.protocol}//${globalThis.location.hostname}:${port}`;
  }
  return "http://localhost:8001";
}

export const API_BASE = resolveApiBase();

const USER_KEY = "sic.user";

export interface StoredUser {
  username: string;
  full_name?: string | null;
  role: string;
}

// The JWT lives in an HttpOnly cookie the browser sends itself; JS never sees it.
// This only tracks "a session probably exists" (the non-secret profile) for route guards.
if (globalThis.window !== undefined) localStorage.removeItem("sic.token");

export const tokenStore = {
  get: (): string | null =>
    globalThis.window === undefined || !localStorage.getItem(USER_KEY) ? null : "session",
  clear: () => {
    localStorage.removeItem("sic.token"); // legacy: tokens used to be stored here
    localStorage.removeItem(USER_KEY);
  },
};

export const userStore = {
  get: (): StoredUser | null => {
    if (globalThis.window === undefined) return null;
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  },
  set: (u: StoredUser) => localStorage.setItem(USER_KEY, JSON.stringify(u)),
};

// The profile flag in localStorage can outlive the HttpOnly cookie (expiry, logout elsewhere,
// server restart), so route guards ask the server once per page load.
let sessionCheck: Promise<boolean> | null = null;
export function hasValidSession(force = false): Promise<boolean> {
  if (!tokenStore.get()) return Promise.resolve(false);
  if (force) sessionCheck = null;
  sessionCheck ??= fetch(`${API_BASE}/api/auth/me`, {
    credentials: "include",
    headers: { "X-Requested-With": "sic", Accept: "application/json" },
  })
    .then((r) => {
      if (r.status === 401) {
        tokenStore.clear();
        sessionCheck = null; // a later login in this page load must re-check
      }
      return r.status !== 401;
    })
    .catch(() => true); // API unreachable: do not bounce to login, pages show their own errors
  return sessionCheck;
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

function buildUrl(path: string, query?: Record<string, unknown>): string {
  let url = `${API_BASE}${path}`;
  if (!query) return url;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    qs.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  const s = qs.toString();
  if (s) url += `?${s}`;
  return url;
}

function buildHeaders(headers: HeadersInit | undefined, hasJson: boolean): Record<string, string> {
  const h: Record<string, string> = {
    // Custom header: the backend requires it on cookie-authenticated writes (CSRF defence).
    "X-Requested-With": "sic",
    Accept: "application/json",
    ...(headers as Record<string, string> | undefined),
  };
  if (hasJson) h["Content-Type"] = "application/json";
  return h;
}

async function parseResponseBody(res: Response): Promise<unknown> {
  const contentType = res.headers.get("content-type") ?? "";
  return contentType.includes("application/json") ? res.json() : res.text();
}

function redirectToLoginOn401(status: number): void {
  if (status !== 401) return;
  tokenStore.clear();
  if (
    globalThis.window !== undefined &&
    !globalThis.location.pathname.startsWith("/login")
  ) {
    globalThis.location.assign("/login");
  }
}

function errorMessageFromBody(data: unknown, statusText: string): string {
  if (typeof data === "object" && data && "detail" in data) {
    const detail = (data as { detail: unknown }).detail;
    if (Array.isArray(detail)) return detail.map((d) => String((d as { msg?: unknown })?.msg ?? d)).join("; ");
    return String(detail);
  }
  if (typeof data === "string") return data;
  return statusText;
}

export async function api<T = unknown>(
  path: string,
  init: RequestInit & { json?: unknown; query?: Record<string, unknown> } = {},
): Promise<T> {
  const { json, query, headers, ...rest } = init;
  const url = buildUrl(path, query);
  const h = buildHeaders(headers, json !== undefined);

  const res = await fetch(url, {
    ...rest,
    credentials: "include",
    headers: h,
    body:
      json === undefined
        ? (rest.body as BodyInit | undefined)
        : JSON.stringify(json),
  });

  if (res.status === 204) return undefined as T;

  const data = await parseResponseBody(res);

  if (!res.ok) {
    redirectToLoginOn401(res.status);
    const msg = errorMessageFromBody(data, res.statusText);
    throw new ApiError(res.status, msg || "Request failed", data);
  }
  return data as T;
}

/* ---------- typed surface ---------- */

export interface Page<T> {
  total: number;
  limit: number;
  offset: number;
  items: T[];
}

export interface VmSnapshot {
  id: string;
  name: string;
  kind: "vm" | "disk";
  status: string;
  created_at: string | null;
  size_gb: number | null;
  source_disk_id: string | null;
  source_disk_name: string | null;
}

export interface SnapshotInventory {
  state: "not_synced" | "ready" | "unsupported" | "error";
  source_credential_id: number;
  last_synced: string | null;
  last_attempted_at: string | null;
  error: string | null;
  items: VmSnapshot[];
}

export interface Server {
  id: number;
  name: string;
  provider: string;
  region?: string | null;
  zone?: string | null;
  instance_type?: string | null;
  status: string;
  public_ip?: string | null;
  private_ip?: string | null;
  vcpu?: number | null;
  memory_gb?: number | null;
  storage_gb?: number | null;
  os?: string | null;
  tags?: Record<string, unknown>;
  extra?: Record<string, unknown> & { snapshot_inventory?: SnapshotInventory };
  datacenter?: string | null;
  hostname?: string | null;
  notes?: string | null;
  cloud_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  last_synced?: string | null;
  ssh_info?: Record<string, unknown> | null;
  ssh_credential_id?: number | null;
  ssh_group?: string | null;
}

export interface Stats {
  total: number;
  running: number;
  stopped: number;
  by_provider: Record<string, number>;
  by_region: Record<string, number>;
  by_status: Record<string, number>;
}

export interface Credential {
  id: number;
  name: string;
  provider: string;
  is_active: boolean;
  config: Record<string, unknown>;
  created_at?: string | null;
}

export interface SyncLog {
  id: number;
  provider?: string | null;
  credential_name?: string | null;
  status: string;
  servers_added: number;
  servers_updated: number;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface DiscoveryNetwork {
  id: number;
  name: string;
  cidr: string;
  datacenter?: string | null;
  environment?: string | null;
  ssh_credential_id?: number | null;
  max_parallel: number;
  timeout_seconds: number;
  is_active: boolean;
  notes?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface DiscoveryJob {
  id: number;
  network_id?: number | null;
  cidr: string;
  status: "queued" | "running" | "success" | "failed" | "stopped";
  total_ips: number;
  scanned_ips: number;
  reachable_ssh: number;
  authenticated: number;
  servers_added: number;
  servers_updated: number;
  duplicates_merged: number;
  failed: number;
  started_at?: string | null;
  completed_at?: string | null;
  error_message?: string | null;
  created_at?: string | null;
}

export interface DiscoveryResult {
  id: number;
  job_id: number;
  ip: string;
  port: number;
  status: "skipped" | "closed" | "open" | "auth_failed" | "success" | "duplicate" | "error";
  server_id?: number | null;
  identity_hash?: string | null;
  hostname?: string | null;
  error_message?: string | null;
  raw_summary: Record<string, unknown>;
  created_at?: string | null;
}

export interface ServerIpAddress {
  id: number;
  server_id: number;
  address: string;
  cidr?: string | null;
  ip_version?: number | null;
  interface_name?: string | null;
  mac_address?: string | null;
  scope: string;
  is_primary: boolean;
  discovered_from_ip?: string | null;
  source: string;
  first_seen_at?: string | null;
  last_seen_at?: string | null;
}

export interface SshCredential {
  id: number;
  name: string;
  username: string;
  auth_method: string;
  port: number;
  is_default: boolean;
  notes?: string | null;
  proxy_host?: string | null;
  proxy_port?: number | null;
  proxy_username?: string | null;
  proxy_auth_method?: string | null;
  created_at?: string | null;
}

export interface DatabaseInstance {
  id: number;
  cloud_id?: string | null;
  name: string;
  provider: string;
  engine?: string | null;
  engine_version?: string | null;
  region?: string | null;
  status: string;
  endpoint?: string | null;
  port?: number | null;
  storage_gb?: number | null;
  instance_type?: string | null;
  last_synced?: string | null;
}

export interface KubernetesCluster {
  id: number;
  cloud_id?: string | null;
  name: string;
  provider: string;
  region?: string | null;
  status: string;
  version?: string | null;
  node_count?: number | null;
  endpoint?: string | null;
  last_synced?: string | null;
}

export interface BlockStorage {
  id: number;
  cloud_id?: string | null;
  name: string;
  provider: string;
  region?: string | null;
  status: string;
  size_gb?: number | null;
  attachment?: string | null;
  attached_server_id?: number | null;
  attached_server_name?: string | null;
  volume_type?: string | null;
  last_synced?: string | null;
}

export interface ObjectStorage {
  id: number;
  cloud_id?: string | null;
  name: string;
  provider: string;
  region?: string | null;
  status: string;
  endpoint?: string | null;
  extra?: Record<string, unknown>;
  last_synced?: string | null;
  user_count?: number;
  bucket_count?: number;
}

export interface ObjectStorageBucket {
  name: string;
  created?: string | null;
}

export interface ObjectStorageUser {
  username: string;
  access: "read" | "write" | "admin";
  quota_gb?: number | null;
  used_gb?: number | null;
}

export interface DnsRecord {
  id: number;
  cloud_id?: string | null;
  name: string;
  provider: string;
  zone?: string | null;
  record_type?: string | null;
  content?: string | null;
  ttl?: number | null;
  proxied?: boolean | null;
  status: string;
  last_synced?: string | null;
}

// Providers whose credentials live under Domains (not Cloud Providers) —
// DNS-only, no compute servers.
export const DNS_PROVIDERS = ["cloudflare", "generic-dns"] as const;

export interface Snapshot {
  date: string;
  total: number;
  running: number;
  stopped: number;
  by_provider: Record<string, number>;
}

export interface CronJob {
  id: number;
  name: string;
  cron_expr: string;
  provider?: string | null;
  is_active: boolean;
  last_run_at?: string | null;
  last_run_status?: string | null;
  next_run_at?: string | null;
}

export interface CronJobCreate {
  name: string;
  cron_expr: string;
  provider?: string | null;
  is_active?: boolean;
}

export interface ApiKey {
  id: number;
  name: string;
  key_prefix: string;
  scopes: Record<string, string[]>; // {feature: [actions]} — same shape as IAM permissions
  allowed_ips?: string[] | null;
  expires_at?: string | null;
  last_used_at?: string | null;
  last_used_ip?: string | null;
  is_active: boolean;
  revoked_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiKeyCreate {
  // No scopes field — a key always gets exactly its creator's current
  // effective permissions, stamped at creation (backend/app/routers/api_keys.py).
  name: string;
  allowed_ips?: string[];
  expires_at?: string;
}

export interface ApiKeyCreateResponse extends ApiKey {
  token: string;
}

export interface ApiKeyAuditLog {
  id: number;
  api_key_id?: number | null;
  user_id?: number | null;
  request_id?: string | null;
  method: string;
  path: string;
  ip_address: string;
  user_agent?: string | null;
  status_code?: number | null;
  decision: "allowed" | "denied";
  denied_reason?: string | null;
  response_time_ms?: number | null;
  created_at: string;
}

export interface ApiKeyEndpointUsage {
  method: string;
  path: string;
  total: number;
  allowed: number;
  denied: number;
  avg_response_time_ms?: number | null;
  last_used_at?: string | null;
}

export interface ApiKeyTimeseriesPoint {
  date: string; // YYYY-MM-DD
  total: number;
  allowed: number;
  denied: number;
}

export interface UserRow {
  id: number;
  username: string;
  full_name?: string | null;
  role: string;
  is_active: boolean;
  created_at?: string | null;
  permissions?: Record<string, string[]>;
  group_ids?: number[];
}

export interface Group {
  id: number;
  name: string;
  description?: string | null;
  permissions: Record<string, string[]>;
  is_super_admin: boolean;
  member_count: number;
  created_at?: string | null;
}

export interface GroupCreate {
  name: string;
  description?: string;
  permissions?: Record<string, string[]>;
}

export interface ServerGroup {
  id: number;
  name: string;
  description?: string | null;
  is_auto: boolean;
  server_count: number;
  created_at?: string | null;
}

export interface ServerGroupCreate {
  name: string;
  description?: string;
}

export interface PermissionCatalog {
  features: string[];
  actions: string[];
  feature_actions: Record<string, string[]>;
  role_baseline: Record<string, Record<string, string[]>>;
}

export interface LoginResponse {
  access_token: string | null;
  token_type: string;
  role: string | null;
  username: string | null;
  full_name: string | null;
  mfa_required: boolean;
  mfa_token: string | null;
}
