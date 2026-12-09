import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, API_BASE, ApiError } from "@/lib/api";
import { Card, PageHeader, CustomSelect } from "@/components/ui-bits";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { Upload, RotateCcw } from "lucide-react";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "Settings — System Control" }] }),
  component: SettingsPage,
});

interface SettingsMap { [key: string]: string }

function SettingsPage() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: () => api<SettingsMap>("/api/settings"),
  });
  const [draft, setDraft] = useState<SettingsMap>({});
  useEffect(() => { if (data) setDraft(data); }, [data]);

  const update = useMutation({
    mutationFn: async (entries: [string, string][]) => {
      for (const [k, v] of entries) {
        await api(`/api/settings/${encodeURIComponent(k)}`, { method: "PUT", json: { value: v } });
      }
    },
    onSuccess: () => {
      toast.success("Settings saved");
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function setDraftValue(k: string, val: string) {
    setDraft((d) => ({ ...d, [k]: val }));
  }

  function save() {
    if (!data) return;
    const changed = Object.entries(draft).filter(([k, v]) => !k.startsWith("branding_") && data[k] !== v);
    if (changed.length === 0) {
      toast.info("Nothing to save");
      return;
    }
    update.mutate(changed);
  }

  // branding_* keys hold base64 image blobs — internal to the Branding card's
  // own upload endpoint, not generic user-editable preferences.
  // Older installs still hold rows for removed settings that nothing reads.
  const genericEntries = Object.entries(draft).filter(
    ([k]) => !k.startsWith("branding_") && !["appearance_compact", "ssh_default_port", "sync_timeout"].includes(k),
  );

  return (
    <div className="p-6 space-y-4">
      <PageHeader title="Settings" description="Application preferences and defaults" />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="lg:col-span-2 space-y-4">
          <Card className="overflow-hidden">
            <div className="px-3 py-2 border-b border-border bg-surface-muted">
              <h3 className="text-sm font-medium">Application</h3>
            </div>
            <div className="p-3 space-y-3">
              {genericEntries.map(([k, v]) => (
                <div key={k} className="grid grid-cols-3 gap-4 items-center">
                  <label className="text-xs font-mono text-muted-foreground">{k}</label>
                  <div className="col-span-2">
                    {(() => {
                      if (k === "rdns_lookup_enabled") {
                        return (
                          <CustomSelect
                            value={v}
                            onChange={(val) => setDraftValue(k, val)}
                            options={[
                              { value: "true",  label: "On (default)" },
                              { value: "false", label: "Off — hide RDNS column" },
                            ]}
                          />
                        );
                      }
                      return (
                        <input
                          value={v}
                          onChange={(e) => setDraftValue(k, e.target.value)}
                          className="w-full px-3 py-1.5 text-sm bg-background border border-border rounded-md font-mono"
                        />
                      );
                    })()}
                  </div>
                </div>
              ))}
              <div className="pt-1">
                <button onClick={save} disabled={update.isPending} className="px-3 py-1.5 text-sm font-medium bg-primary text-primary-foreground rounded-md disabled:opacity-60">
                  {update.isPending ? "Saving…" : "Save changes"}
                </button>
              </div>
            </div>
          </Card>

          <BrandingCard />
          <ChangePasswordCard />
          <LdapCard />
        </div>

        <div className="space-y-4">
          <MfaCard />
        </div>
      </div>
    </div>
  );
}

// Bust the browser's cached /api/branding/{slot} image after upload/reset —
// query param forces a fresh fetch since the URL itself never changes.
function brandingUrl(slot: "logo" | "favicon", version: number) {
  return `${API_BASE}/api/branding/${slot}?v=${version}`;
}

function BrandingSlot({ slot, label, hint }: Readonly<{ slot: "logo" | "favicon"; label: string; hint: string }>) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState(0);
  const [exists, setExists] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(brandingUrl(slot, version)).then((r) => {
      if (!cancelled) setExists(r.ok);
    });
    return () => { cancelled = true; };
  }, [slot, version]);

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      await api(`/api/branding/${slot}`, { method: "POST", body: form });
    },
    onSuccess: () => {
      toast.success(`${label} updated`);
      setVersion((v) => v + 1);
      qc.invalidateQueries({ queryKey: ["branding"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reset = useMutation({
    mutationFn: () => api(`/api/branding/${slot}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(`${label} reset to default`);
      setVersion((v) => v + 1);
      qc.invalidateQueries({ queryKey: ["branding"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="flex items-center gap-3">
      <div className="size-10 rounded-lg border border-border bg-muted/30 flex items-center justify-center overflow-hidden shrink-0">
        {exists ? (
          <img src={brandingUrl(slot, version)} alt={label} className="max-w-full max-h-full object-contain" />
        ) : (
          <span className="text-[11px] text-muted-foreground">Default</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload.mutate(file);
          e.target.value = "";
        }}
      />
      <button
        onClick={() => fileRef.current?.click()}
        disabled={upload.isPending}
        className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-border rounded-md hover:bg-muted disabled:opacity-50"
      >
        <Upload className="size-3.5" /> {upload.isPending ? "Uploading…" : "Upload"}
      </button>
      {exists && (
        <button
          onClick={() => reset.mutate()}
          disabled={reset.isPending}
          title="Reset to default"
          className="p-1.5 border border-border rounded-md hover:bg-muted text-muted-foreground disabled:opacity-50"
        >
          <RotateCcw className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function BrandingCard() {
  return (
    <Card className="overflow-hidden">
      <div className="px-3 py-2 border-b border-border bg-surface-muted">
        <h3 className="text-sm font-medium">Branding</h3>
      </div>
      <div className="p-3 space-y-3">
        <BrandingSlot slot="logo" label="Logo" hint="Shown in the sidebar. PNG, JPG, WEBP, or animated GIF." />
        <BrandingSlot slot="favicon" label="Favicon" hint="Shown in the browser tab. Animated GIFs display as a static frame in the tab." />
      </div>
    </Card>
  );
}

function MfaCard() {
  const qc = useQueryClient();
  const [step, setStep] = useState<"idle" | "setup" | "disable">("idle");
  const [setupData, setSetupData] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");

  const status = useQuery({ queryKey: ["mfaStatus"], queryFn: () => api<{ enabled: boolean }>("/api/auth/mfa/status") });
  const enabled = status.data?.enabled ?? false;

  const setup = useMutation({
    mutationFn: () => api<{ secret: string; uri: string }>("/api/auth/mfa/setup", { method: "POST" }),
    onSuccess: (d) => { setSetupData(d); setStep("setup"); setCode(""); },
    onError: (e: Error) => toast.error(e.message),
  });
  const enable = useMutation({
    mutationFn: () => api("/api/auth/mfa/enable", { method: "POST", json: { code } }),
    onSuccess: () => { toast.success("MFA enabled"); setStep("idle"); setCode(""); qc.invalidateQueries({ queryKey: ["mfaStatus"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const disable = useMutation({
    mutationFn: () => api("/api/auth/mfa/disable", { method: "POST", json: { code } }),
    onSuccess: () => { toast.success("MFA disabled"); setStep("idle"); setCode(""); qc.invalidateQueries({ queryKey: ["mfaStatus"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const inp = "w-full px-3 py-1.5 text-sm border border-border rounded-md bg-background font-mono focus:outline-none focus:ring-1 focus:ring-ring";

  return (
    <Card className="overflow-hidden">
      <div className="px-3 py-2 border-b border-border bg-surface-muted">
        <h3 className="text-sm font-medium">Two-factor authentication</h3>
      </div>
      <div className="p-3 space-y-3">
        <div className="flex flex-col gap-2">
          <div>
            <p className="text-sm font-medium">{enabled ? "Enabled" : "Disabled"}</p>
            <p className="text-xs text-muted-foreground">Authenticator app (1Password, Authy, Google Authenticator).</p>
          </div>
          {!enabled && step === "idle" && (
            <button onClick={() => setup.mutate()} disabled={setup.isPending}
              className="px-3 py-1.5 text-sm bg-primary text-primary-foreground rounded-md hover:opacity-90 disabled:opacity-50">
              {setup.isPending ? "…" : "Enable MFA"}
            </button>
          )}
          {enabled && step === "idle" && (
            <button onClick={() => { setStep("disable"); setCode(""); }}
              className="px-3 py-1.5 text-sm border border-destructive/30 text-destructive rounded-md hover:bg-destructive/10">
              Disable MFA
            </button>
          )}
        </div>

        {step === "setup" && setupData && (
          <div className="space-y-3 border border-border rounded-md p-4 bg-muted/30">
            <p className="text-xs text-muted-foreground">Scan the QR code or enter the secret manually in your authenticator app, then enter the 6-digit code to confirm.</p>
            <QRCodeSVG
              value={setupData.uri}
              size={176}
              level="M"
              includeMargin
              className="rounded-md border border-border bg-white p-2"
            />
            <div className="font-mono text-xs bg-background border border-border rounded px-3 py-2 break-all select-all">{setupData.secret}</div>
            <input className={inp} placeholder="6-digit code" maxLength={6} value={code} onChange={e => setCode(e.target.value)} />
            <div className="flex gap-2">
              <button onClick={() => enable.mutate()} disabled={code.length < 6 || enable.isPending}
                className="px-3 py-1.5 text-sm bg-primary text-primary-foreground rounded-md disabled:opacity-50">
                {enable.isPending ? "Verifying…" : "Confirm & enable"}
              </button>
              <button onClick={() => setStep("idle")} className="px-3 py-1.5 text-sm border border-border rounded-md hover:bg-muted">Cancel</button>
            </div>
          </div>
        )}

        {step === "disable" && (
          <div className="space-y-3 border border-destructive/30 rounded-md p-4 bg-destructive/5">
            <p className="text-xs text-muted-foreground">Enter your current 6-digit code to disable MFA.</p>
            <input className={inp} placeholder="6-digit code" maxLength={6} value={code} onChange={e => setCode(e.target.value)} />
            <div className="flex gap-2">
              <button onClick={() => disable.mutate()} disabled={code.length < 6 || disable.isPending}
                className="px-3 py-1.5 text-sm bg-destructive text-white rounded-md disabled:opacity-50">
                {disable.isPending ? "Disabling…" : "Disable MFA"}
              </button>
              <button onClick={() => setStep("idle")} className="px-3 py-1.5 text-sm border border-border rounded-md hover:bg-muted">Cancel</button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function ChangePasswordCard() {
  // LDAP passwords live in the directory; the API rejects changes for those users.
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<{ auth_source?: string }>("/api/auth/me") });
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");

  const change = useMutation({
    mutationFn: () => api("/api/auth/change-password", { method: "PUT", json: { current_password: cur, new_password: next } }),
    onSuccess: () => { toast.success("Password changed"); setCur(""); setNext(""); setConfirm(""); },
    onError: (e: Error) => toast.error(e.message),
  });

  const inp = "w-full px-3 py-1.5 text-sm border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-ring";
  const valid = cur && next && next === confirm && next.length >= 8;

  if (me.data?.auth_source === "ldap") return null;

  return (
    <Card className="overflow-hidden">
      <div className="px-3 py-2 border-b border-border bg-surface-muted">
        <h3 className="text-sm font-medium">Change password</h3>
      </div>
      <div className="p-3 space-y-3 max-w-sm">
        <div>
          <label htmlFor="current-password" className="text-xs text-muted-foreground font-medium block mb-1">Current password</label>
          <input id="current-password" type="password" className={inp} value={cur} onChange={e => setCur(e.target.value)} />
        </div>
        <div>
          <label htmlFor="new-password" className="text-xs text-muted-foreground font-medium block mb-1">New password</label>
          <input id="new-password" type="password" className={inp} value={next} onChange={e => setNext(e.target.value)} />
        </div>
        <div>
          <label htmlFor="confirm-password" className="text-xs text-muted-foreground font-medium block mb-1">Confirm new password</label>
          <input id="confirm-password" type="password" className={inp} value={confirm} onChange={e => setConfirm(e.target.value)} />
          {confirm && next !== confirm && <p className="text-xs text-destructive mt-1">Passwords don't match</p>}
          {next && next.length < 8 && <p className="text-xs text-destructive mt-1">Min 8 characters</p>}
        </div>
        <button onClick={() => change.mutate()} disabled={!valid || change.isPending}
          className="px-3 py-1.5 text-sm bg-primary text-primary-foreground rounded-md disabled:opacity-50">
          {change.isPending ? "Saving…" : "Change password"}
        </button>
      </div>
    </Card>
  );
}

const LDAP_TEXT_FIELDS = [
  ["server_url", "Server URL (ldap:// or ldaps://)"],
  ["bind_dn", "Bind DN"],
  ["user_base_dn", "User base DN"],
  ["user_filter", "User filter"],
  ["group_base_dn", "Group base DN"],
  ["group_filter", "Group filter"],
  ["username_attr", "Username attribute"],
  ["fullname_attr", "Full name attribute"],
] as const;

type LdapConfig = Record<(typeof LDAP_TEXT_FIELDS)[number][0], string | null> & {
  enabled: boolean;
  start_tls: boolean;
  ca_cert_pem: string | null;
  default_role: string;
  cache_ttl_hours: number | string;
  timeout_s: number | string;
  has_bind_password: boolean;
};

interface LdapTestResult {
  ok: boolean;
  message: string;
  group_dns: string[];
  iam_groups: { id: number; name: string }[];
}

function LdapCard() {
  const qc = useQueryClient();
  const config = useQuery({
    queryKey: ["ldapConfig"],
    queryFn: () => api<LdapConfig>("/api/ldap/config"),
    retry: false,
  });
  const [draft, setDraft] = useState<LdapConfig | null>(null);
  const [bindPassword, setBindPassword] = useState("");
  const [testUser, setTestUser] = useState("");
  const [testPassword, setTestPassword] = useState("");
  useEffect(() => { if (config.data) setDraft(config.data); }, [config.data]);

  const save = useMutation({
    mutationFn: (d: LdapConfig) => {
      const num = (v: number | string) => (v === "" ? null : Number(v));
      return api<LdapConfig>("/api/ldap/config", {
        method: "PUT",
        json: {
          ...Object.fromEntries(LDAP_TEXT_FIELDS.map(([k]) => [k, (d[k] ?? "").trim() || null])),
          enabled: d.enabled,
          start_tls: d.start_tls,
          ca_cert_pem: d.ca_cert_pem?.trim() || null,
          default_role: d.default_role,
          cache_ttl_hours: num(d.cache_ttl_hours),
          timeout_s: num(d.timeout_s),
          bind_password: bindPassword || null,
        },
      });
    },
    onSuccess: (saved) => {
      toast.success("LDAP settings saved");
      setBindPassword("");
      setDraft(saved);
      qc.setQueryData(["ldapConfig"], saved);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const testConnection = useMutation({
    mutationFn: () => api<LdapTestResult>("/api/ldap/test", { method: "POST", json: {} }),
    onSuccess: (r) => { (r.ok ? toast.success : toast.error)(r.message); },
    onError: (e: Error) => toast.error(e.message),
  });
  const testLogin = useMutation({
    mutationFn: () => api<LdapTestResult>("/api/ldap/test", { method: "POST", json: { username: testUser, password: testPassword } }),
    onSuccess: () => setTestPassword(""),
    onError: (e: Error) => toast.error(e.message),
  });

  if (config.error instanceof ApiError && config.error.status === 403) return null;

  const inp = "w-full px-3 py-1.5 text-sm border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-ring";
  const lbl = "text-xs text-muted-foreground font-medium block mb-1";
  const btn = "px-3 py-1.5 text-sm border border-border rounded-md hover:bg-muted disabled:opacity-50";
  const set = <K extends keyof LdapConfig>(k: K, v: LdapConfig[K]) => setDraft((d) => d && { ...d, [k]: v });

  return (
    <Card className="overflow-hidden">
      <div className="px-3 py-2 border-b border-border bg-surface-muted">
        <h3 className="text-sm font-medium">LDAP</h3>
      </div>
      {config.error && <p role="alert" className="p-3 text-xs text-destructive">{config.error.message}</p>}
      {draft && (
        <div className="p-3 space-y-3">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(draft); }}>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={draft.enabled} onChange={(e) => set("enabled", e.target.checked)} />
              Enable LDAP
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.start_tls} onChange={(e) => set("start_tls", e.target.checked)} />
              Use StartTLS
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {LDAP_TEXT_FIELDS.map(([k, label]) => (
                <div key={k}>
                  <label htmlFor={`ldap-${k}`} className={lbl}>{label}</label>
                  <input id={`ldap-${k}`} className={`${inp} font-mono`} value={draft[k] ?? ""} onChange={(e) => set(k, e.target.value)} />
                </div>
              ))}
              <div>
                <label htmlFor="ldap-bind-password" className={lbl}>Bind password</label>
                <input id="ldap-bind-password" type="password" autoComplete="new-password" className={inp}
                  placeholder={draft.has_bind_password ? "Saved — leave blank to keep" : "Not set"}
                  value={bindPassword} onChange={(e) => setBindPassword(e.target.value)} />
              </div>
              <div role="group" aria-labelledby="ldap-default-role">
                <span id="ldap-default-role" className={lbl}>Default role</span>
                <CustomSelect value={draft.default_role} onChange={(v) => set("default_role", v)}
                  options={[{ value: "read" }, { value: "write" }]} />
              </div>
              <div>
                <label htmlFor="ldap-cache-ttl" className={lbl}>Cached login TTL (hours, 0–720)</label>
                <input id="ldap-cache-ttl" type="number" min={0} max={720} required className={inp}
                  value={draft.cache_ttl_hours} onChange={(e) => set("cache_ttl_hours", e.target.value)} />
              </div>
              <div>
                <label htmlFor="ldap-timeout" className={lbl}>Timeout (seconds, 1–30)</label>
                <input id="ldap-timeout" type="number" min={1} max={30} required className={inp}
                  value={draft.timeout_s} onChange={(e) => set("timeout_s", e.target.value)} />
              </div>
            </div>
            <div>
              <label htmlFor="ldap-ca-cert" className={lbl}>CA certificate (PEM)</label>
              <textarea id="ldap-ca-cert" rows={5} className={`${inp} font-mono`} value={draft.ca_cert_pem ?? ""}
                onChange={(e) => set("ca_cert_pem", e.target.value)} />
            </div>
            <button type="submit" disabled={save.isPending}
              className="px-3 py-1.5 text-sm bg-primary text-primary-foreground rounded-md disabled:opacity-50">
              {save.isPending ? "Saving…" : "Save LDAP settings"}
            </button>
          </form>

          <div className="border-t border-border pt-3 space-y-3">
            <p className="text-xs text-muted-foreground">Tests use the saved configuration. Save changes first.</p>
            <button type="button" onClick={() => testConnection.mutate()} disabled={testConnection.isPending} className={btn}>
              {testConnection.isPending ? "Testing…" : "Test connection"}
            </button>
            <form className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end" onSubmit={(e) => { e.preventDefault(); testLogin.mutate(); }}>
              <div>
                <label htmlFor="ldap-test-username" className={lbl}>Test username</label>
                <input id="ldap-test-username" autoComplete="off" required className={inp} value={testUser} onChange={(e) => setTestUser(e.target.value)} />
              </div>
              <div>
                <label htmlFor="ldap-test-password" className={lbl}>Test password</label>
                <input id="ldap-test-password" type="password" autoComplete="new-password" required className={inp}
                  value={testPassword} onChange={(e) => setTestPassword(e.target.value)} />
              </div>
              <button type="submit" disabled={testLogin.isPending} className={btn}>
                {testLogin.isPending ? "Testing…" : "Test login"}
              </button>
            </form>
            {testLogin.data && (
              <div role="status" className="text-xs space-y-1 break-all">
                <p className={testLogin.data.ok ? "text-emerald-700" : "text-destructive"}>{testLogin.data.message}</p>
                {testLogin.data.ok && (
                  <>
                    <p className="font-medium">Group DNs</p>
                    {testLogin.data.group_dns.length === 0 && <p>None</p>}
                    <ul className="font-mono">
                      {testLogin.data.group_dns.map((dn) => <li key={dn}>{dn}</li>)}
                    </ul>
                    <p className="font-medium">Mapped IAM groups</p>
                    <p>{testLogin.data.iam_groups.map((g) => g.name).join(", ") || "None"}</p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
