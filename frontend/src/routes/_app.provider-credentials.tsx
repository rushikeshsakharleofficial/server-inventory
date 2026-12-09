import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Page, type Server } from "@/lib/api";
import { useCurrentUser } from "@/lib/auth";
import { confirmAsync, PageHeader } from "@/components/ui-bits";
import { SmartTable, type SmartTableColumn } from "@/components/SmartTable";
import { toast } from "sonner";
import {
  Copy, Eye, EyeOff, ExternalLink,
  Search, Plus, X, Check, History, Pencil,
  Lock, RefreshCw,
} from "lucide-react";

export const Route = createFileRoute("/_app/provider-credentials")({
  head: () => ({ meta: [{ title: "Provider credentials — System Control" }] }),
  component: ProviderCredentialsPage,
});

// ─── Types ────────────────────────────────────────────────────────────────────

interface Cred {
  id: number;
  name: string;
  provider: string;
  is_active: boolean;
  config: Record<string, string>;
  created_at: string | null;
}

// ─── Provider meta ────────────────────────────────────────────────────────────

const PROVIDER_META: Record<string, { type: string; initials: string }> = {
  ovh:          { type: "Cloud", initials: "OVH" },
  contabo:      { type: "VPS", initials: "CO" },
  hetzner:      { type: "Cloud", initials: "HZ" },
  wavecom:      { type: "Hosting", initials: "WC" },
  linode:       { type: "Cloud", initials: "LN" },
  hivelocity:   { type: "IP / DC", initials: "HV" },
  racknerd:     { type: "VPS", initials: "RN" },
  hostkey:      { type: "Hosting", initials: "HK" },
  ipxo:         { type: "IP Lease", initials: "IX" },
  hostwind:     { type: "Cloud", initials: "HW" },
  rackzar:      { type: "VPS", initials: "RZ" },
  colocrossing: { type: "Colocation", initials: "CC" },
  aws:          { type: "Cloud", initials: "AWS" },
  gcp:          { type: "Cloud", initials: "GCP" },
  azure:        { type: "Cloud", initials: "AZ" },
  digitalocean: { type: "Cloud", initials: "DO" },
};
const provMeta = (p: string) => PROVIDER_META[p.toLowerCase()] ?? { type: "Provider", initials: p.slice(0, 2).toUpperCase() };

// ─── Seed demo credentials if table empty ────────────────────────────────────

// ─── Helpers ──────────────────────────────────────────────────────────────────

function relativeTime(ts: string | null): string {
  if (!ts) return "—";
  const diff = Date.now() - new Date(ts).getTime();
  const h = Math.floor(diff / 3600000);
  if (h < 1) return "Just now";
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return `${Math.floor(d / 7)}w ago`;
}

function TagBadge({ tag }: Readonly<{ tag: string }>) {
  return (
    <span className="whitespace-nowrap rounded-md border border-border bg-muted px-2 py-px text-[11px] font-medium text-muted-foreground">
      {tag}
    </span>
  );
}

function MfaBadge({ enabled }: Readonly<{ enabled: boolean }>) {
  return (
    <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${enabled ? "border-success/20 bg-success/10 text-success" : "border-destructive/20 bg-destructive/10 text-destructive"}`}>
      {enabled ? "Yes" : "No"}
    </span>
  );
}

// ─── Copy button ──────────────────────────────────────────────────────────────

function copyToClipboard(text: string): boolean {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text);
    return true;
  }
  // Fallback for insecure (non-HTTPS) contexts where the Clipboard API is unavailable.
  // ponytail: execCommand is deprecated but remains the only copy path outside secure
  // contexts; no upgrade until browsers drop it entirely.
  const el = document.createElement("textarea");
  el.value = text;
  el.style.position = "fixed";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.select();
  const ok = document.execCommand("copy"); // NOSONAR
  el.remove();
  return ok;
}

function CopyBtn({ value, label, title, isSecret = false, credId, field, isAdmin, small = false }: Readonly<{
  value?: string; label?: string; title: string;
  isSecret?: boolean; credId?: number; field?: string; isAdmin?: boolean; small?: boolean;
}>) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    if (isSecret && credId && field) {
      if (!isAdmin) { toast.error("Admin role required to copy passwords"); return; }
      try {
        const res = await api<{ value: string }>(`/api/credentials/${credId}/copy-secret`, {
          method: "POST", json: { field },
        });
        if (!copyToClipboard(res.value)) { toast.error("Failed to copy"); return; }
        toast.success(`${title} copied`);
        setCopied(true); setTimeout(() => setCopied(false), 2000);
      } catch { toast.error("Failed to copy"); }
      return;
    }
    if (!value) return;
    if (!copyToClipboard(value)) { toast.error("Failed to copy"); return; }
    toast.success(`${title} copied`);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  }

  return (
    <button onClick={handleCopy} title={title}
      className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-border transition-colors hover:bg-muted ${small ? "px-1 py-0.5" : "px-1.5 py-1"} ${copied ? "bg-success/10 text-success" : "bg-surface text-muted-foreground"}`}>
      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      {label && <span className="text-[11px] font-medium">{label}</span>}
    </button>
  );
}

// ─── Reveal button ────────────────────────────────────────────────────────────

function RevealBtn({ credId, field = "password", onReveal }: Readonly<{
  credId: number; field?: string; onReveal: (val: string) => void;
}>) {
  const [loading, setLoading] = useState(false);
  async function handle() {
    if (!(await confirmAsync("Reveal password? This action will be audit logged."))) return;
    setLoading(true);
    try {
      const res = await api<{ value: string }>(`/api/credentials/${credId}/reveal-secret`, {
        method: "POST", json: { field },
      });
      onReveal(res.value);
    } catch { toast.error("Reveal failed — admin role required"); }
    finally { setLoading(false); }
  }
  return (
    <button onClick={handle} title="Reveal password" className="cursor-pointer rounded-md border border-border bg-surface px-1 py-1 text-muted-foreground hover:bg-muted">
      {loading ? <RefreshCw className="size-3 animate-spin" /> : <Eye className="size-3" />}
    </button>
  );
}

// ─── Password cell ────────────────────────────────────────────────────────────

function PasswordCell({ cred, isAdmin }: Readonly<{ cred: Cred; isAdmin: boolean }>) {
  const [revealed, setRevealed] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-1">
      <span className="font-mono text-xs text-foreground">
        {revealed ?? "••••••••••••"}
      </span>
      {revealed && (
        <button onClick={() => setRevealed(null)} title="Hide" className="cursor-pointer rounded border border-border bg-surface px-1 py-0.5 text-muted-foreground hover:bg-muted">
          <EyeOff className="size-3" />
        </button>
      )}
      {!revealed && isAdmin && (
        <RevealBtn credId={cred.id} onReveal={setRevealed} />
      )}
      <CopyBtn title="Copy password" isSecret credId={cred.id} field="password" isAdmin={isAdmin} label="Copy" small />
    </div>
  );
}

// ─── Details Drawer ───────────────────────────────────────────────────────────

function DetailsDrawer({ cred, isAdmin, onClose, onEdit }: Readonly<{
  cred: Cred; isAdmin: boolean; onClose: () => void; onEdit: (c: Cred) => void;
}>) {
  const [tab, setTab] = useState<"details" | "audit" | "notes">("details");
  const [revealed, setRevealed] = useState<string | null>(null);
  const m = provMeta(cred.provider);
  const cfg = cred.config;
  const tags = (cfg.tags ?? "").split(",").map(t => t.trim()).filter(Boolean);
  const mfaOn = cfg.mfa_enabled === "true";

  return (
    <div className="flex h-full w-[340px] flex-col border-l border-border bg-surface">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-border px-5 pb-3 pt-4">
        <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
          {(cred.config.logo_data || cred.config.logo_url)
            ? <img src={cred.config.logo_data || cred.config.logo_url} alt={cred.name} className="size-9 object-contain" onError={e => { (e.target as HTMLImageElement).hidden = true; }} />
            : <span className="text-[11px] font-medium text-muted-foreground">{m.initials}</span>
          }
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-medium text-foreground">{cred.name}</span>
            <span className={`rounded-md border px-1.5 py-px text-[11px] font-medium ${cred.is_active ? "border-success/20 bg-success/10 text-success" : "border-border bg-muted text-muted-foreground"}`}>
              {cred.is_active ? "Active" : "Inactive"}
            </span>
          </div>
          <div className="mt-px text-[11px] text-muted-foreground">{m.type}</div>
        </div>
        <button onClick={onClose} className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-border px-5">
        {(["details", "audit", "notes"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`cursor-pointer border-b-2 px-3 py-2 text-xs font-medium transition-colors ${tab === t ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {t === "audit" ? "Audit log" : t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {tab === "details" && (
          <div className="flex flex-col gap-3.5">
            <DrawerRow label="Login URL">
              {isSshRdp(cfg) ? <span className="text-xs text-muted-foreground">N/A</span> : (
                <>
                  <a href={cfg.login_url} target="_blank" rel="noreferrer" className="text-xs text-info hover:underline">{cfg.login_url}</a>
                  <div className="flex gap-1">
                    <CopyBtn value={cfg.login_url} title="Copy URL" small />
                    <a href={cfg.login_url} target="_blank" rel="noreferrer" className="inline-flex rounded border border-border bg-surface px-1 py-0.5 text-muted-foreground hover:bg-muted">
                      <ExternalLink className="size-3" />
                    </a>
                  </div>
                </>
              )}
            </DrawerRow>
            <DrawerRow label="Username / email">
              <span className="text-xs text-foreground">{cfg.username ?? "—"}</span>
              <CopyBtn value={cfg.username} title="Copy username" small />
            </DrawerRow>
            <DrawerRow label="Password">
              <span className="font-mono text-xs text-foreground">{revealed ?? "••••••••••••"}</span>
              <div className="flex gap-1">
                {revealed
                  ? <button onClick={() => setRevealed(null)} className="cursor-pointer rounded border border-border bg-surface px-1 py-0.5 text-muted-foreground hover:bg-muted"><EyeOff className="size-3" /></button>
                  : isAdmin && <RevealBtn credId={cred.id} onReveal={setRevealed} />}
                <CopyBtn title="Copy password" isSecret credId={cred.id} field="password" isAdmin={isAdmin} small />
              </div>
            </DrawerRow>
            {isSshRdp(cfg) && (
              <DrawerRow label="Applies to">
                <VmScopeValue config={cfg} />
              </DrawerRow>
            )}
            <DrawerRow label="MFA status">
              <MfaBadge enabled={mfaOn} />
            </DrawerRow>
            <DrawerRow label="Owner">
              <div className="flex items-center gap-1.5">
                <div className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-muted">
                  <span className="text-[11px] font-medium text-muted-foreground">{(cfg.owner ?? "?").slice(0, 2).toUpperCase()}</span>
                </div>
                <span className="text-xs text-foreground">{cfg.owner ?? "—"}</span>
              </div>
            </DrawerRow>
            {tags.length > 0 && (
              <DrawerRow label="Tags">
                <div className="flex flex-wrap gap-1">
                  {tags.map(t => <TagBadge key={t} tag={t} />)}
                </div>
              </DrawerRow>
            )}
            <DrawerRow label="Last updated">
              <span className="text-xs text-foreground">{cred.created_at ? new Date(cred.created_at).toLocaleString("en-GB") : "—"}</span>
            </DrawerRow>
            {cfg.notes && (
              <div>
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">Notes</div>
                <p className="text-xs leading-relaxed text-foreground">{cfg.notes}</p>
              </div>
            )}
          </div>
        )}
        {tab === "audit" && (
          <div className="py-8 text-center text-xs text-muted-foreground">
            <History className="mx-auto mb-2 size-6 opacity-30" />
            Audit events logged in Event Logs
          </div>
        )}
        {tab === "notes" && (
          <p className="text-[13px] leading-relaxed text-foreground">{cfg.notes || "No notes added"}</p>
        )}
      </div>

      {/* Footer actions */}
      <div className="grid grid-cols-2 gap-2 border-t border-border px-4 py-3">
        {!isSshRdp(cfg) && (
          <>
            <a href={cfg.login_url} target="_blank" rel="noreferrer"
              className="flex items-center justify-center gap-1 rounded-lg border border-border bg-surface p-2 text-xs font-medium text-foreground hover:bg-muted">
              <ExternalLink className="size-3.5" /> Open login
            </a>
            <CopyBtn value={cfg.login_url} title="URL" label="Copy URL" small={false} />
          </>
        )}
        <CopyBtn value={cfg.username} title="Username" label="Copy username" small={false} />
        <CopyBtn title="Copy password" isSecret credId={cred.id} field="password" isAdmin={isAdmin} label="Copy password" />
      </div>
      <div className="px-4 pb-4">
        <button onClick={() => onEdit(cred)}
          className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-surface p-2 text-xs font-medium text-foreground hover:bg-muted">
          Edit credential
        </button>
      </div>
    </div>
  );
}

function DrawerRow({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

// ─── VM scope (SSH/RDP) ───────────────────────────────────────────────────────

const isSshRdp = (c: { provider_type?: string }) => c.provider_type === "SSH/RDP";
const parseIds = (csv?: string) => (csv ?? "").split(",").filter(Boolean).map(Number);

// shortcut: first 500 servers only (API page maximum), add server-side search past that.
function useServerList() {
  return useQuery({
    queryKey: ["provider-creds-servers"],
    queryFn: () => api<Page<Server>>("/api/servers", { query: { limit: 500 } }),
    staleTime: 30_000,
    retry: false,
  });
}

function VmPicker({ value, onChange }: Readonly<{ value: string; onChange: (csv: string) => void }>) {
  const serversQ = useServerList();
  const [search, setSearch] = useState("");
  const selected = new Set(parseIds(value));
  const q = search.toLowerCase();
  const shown = (serversQ.data?.items ?? []).filter(s => `${s.name} ${s.public_ip ?? ""} ${s.private_ip ?? ""}`.toLowerCase().includes(q));

  if (serversQ.isLoading) return <p style={{ fontSize: 12, color: "#9ca3af", margin: 0 }}>Loading VMs…</p>;
  if (serversQ.isError) return <p style={{ fontSize: 12, color: "#ef4444", margin: 0 }}>Could not load the server list. You may not have access to it.</p>;

  return (
    <Field label={`VMs (${selected.size} selected)`}>
      <input aria-label="Search VMs" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name or IP…" />
      <div style={{ maxHeight: 160, overflowY: "auto", border: "1px solid #e5e7eb", borderRadius: 8, marginTop: 6, padding: "4px 10px" }}>
        {shown.map(s => (
          <label key={s.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", cursor: "pointer" }}>
            <input type="checkbox" style={{ width: "auto" }} checked={selected.has(s.id)} onChange={e => {
              const next = new Set(selected);
              if (e.target.checked) next.add(s.id); else next.delete(s.id);
              onChange([...next].join(","));
            }} />
            <span>{s.name}</span>
            <span style={{ fontSize: 11, color: "#9ca3af" }}>{s.public_ip ?? s.private_ip}</span>
          </label>
        ))}
        {shown.length === 0 && <p style={{ fontSize: 12, color: "#9ca3af", margin: "6px 0" }}>No VMs found.</p>}
      </div>
    </Field>
  );
}

function VmScopeValue({ config }: Readonly<{ config: Record<string, string> }>) {
  const serversQ = useServerList();
  const ids = parseIds(config.server_ids);
  let text = "All VMs (common)";
  if (config.scope === "specific") {
    const names = (serversQ.data?.items ?? []).filter(s => ids.includes(s.id)).map(s => s.name);
    text = serversQ.data ? names.join(", ") || "No matching VMs" : `${ids.length} selected VM(s)`;
  }
  return <span style={{ fontSize: 12, color: "#374151" }}>{text}</span>;
}

// ─── Add/Edit Modal ───────────────────────────────────────────────────────────

interface CredForm {
  name: string; provider: string; login_url: string; username: string;
  password: string; provider_type: string; owner: string; tags: string;
  notes: string; mfa_enabled: string; status: string; logo_url: string; logo_data: string;
  scope: string; server_ids: string;
}

const EMPTY_FORM: CredForm = {
  name: "", provider: "", login_url: "", username: "", password: "",
  provider_type: "Cloud", owner: "", tags: "", notes: "", mfa_enabled: "false", status: "active", logo_url: "", logo_data: "",
  scope: "common", server_ids: "",
};

function CredModal({ initial, onClose, onSave }: Readonly<{
  initial?: Cred | null; onClose: () => void;
  onSave: (data: { name: string; provider: string; config: Record<string, string> }) => void;
}>) {
  const [form, setForm] = useState<CredForm>(() => {
    if (!initial) return EMPTY_FORM;
    const c = initial.config;
    return {
      name: initial.name, provider: initial.provider,
      login_url: c.login_url ?? "", username: c.username ?? "",
      password: "", // never pre-fill password
      provider_type: c.provider_type ?? "Cloud", owner: c.owner ?? "",
      tags: c.tags ?? "", notes: c.notes ?? "", mfa_enabled: c.mfa_enabled ?? "false",
      status: initial.is_active ? "active" : "disabled", logo_url: c.logo_url ?? "", logo_data: c.logo_data ?? "",
      scope: c.scope ?? "common", server_ids: c.server_ids ?? "",
    };
  });
  const [showPw, setShowPw] = useState(false);
  const set = (k: keyof CredForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const { name, provider, password, ...rest } = form;
    const config: Record<string, string> = { ...rest };
    const specific = isSshRdp(rest) && rest.scope === "specific";
    if (specific && !rest.server_ids) { toast.error("Select at least one VM"); return; }
    // Always sent: the backend merges config, so an omitted key would keep stale VMs.
    if (!specific) config.server_ids = "";
    if (isSshRdp(rest)) config.login_url = "";
    if (password) config.password = password;
    onSave({ name, provider: provider.toLowerCase(), config });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="max-h-[90vh] w-[520px] overflow-y-auto rounded-lg bg-surface shadow-lg">
        <div className="flex items-center justify-between border-b border-border px-6 pb-4 pt-5">
          <h2 className="text-[15px] font-medium text-foreground">{initial ? "Edit credential" : "Add credential"}</h2>
          <button onClick={onClose} className="cursor-pointer text-muted-foreground hover:text-foreground"><X className="size-4" /></button>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-3.5 px-6 py-5">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Platform name *"><input required value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value, provider: f.provider || e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "") }))} placeholder="OVH Cloud" /></Field>
            <Field label="Login URL"><input value={isSshRdp(form) ? "" : form.login_url} onChange={set("login_url")} disabled={isSshRdp(form)} placeholder={isSshRdp(form) ? "N/A" : "https://..."} /></Field>
          </div>
          <Field label="Logo">
            <div className="flex items-center gap-1.5">
              {(form.logo_data || form.logo_url) && (
                <img src={form.logo_data || form.logo_url} alt="logo" className="size-7 shrink-0 rounded border border-border object-contain" onError={e => { (e.target as HTMLImageElement).hidden = true; }} />
              )}
              <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-border bg-muted px-2.5 py-2 text-xs font-medium hover:bg-muted/70">
                Upload{" "}
                <input type="file" accept="image/*" className="hidden" onChange={e => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = ev => setForm(f => ({ ...f, logo_data: ev.target?.result as string, logo_url: "" }));
                  reader.readAsDataURL(file);
                }} />
              </label>
              <input value={form.logo_url} onChange={e => setForm(f => ({ ...f, logo_url: e.target.value, logo_data: "" }))} placeholder="Or paste URL…" className="flex-1" />
              {form.logo_data && (
                <button type="button" onClick={() => setForm(f => ({ ...f, logo_data: "" }))} className="shrink-0 cursor-pointer text-[11px] text-destructive">✕</button>
              )}
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Username / email"><input value={form.username} onChange={set("username")} placeholder="user@example.com" /></Field>
            <Field label="Password">
              <div className="relative">
                <input type={showPw ? "text" : "password"} value={form.password} onChange={set("password")} placeholder={initial ? "Leave blank to keep" : "Enter password"} className="pr-8!" />
                <button type="button" onClick={() => setShowPw(p => !p)} className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground">
                  {showPw ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              </div>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Provider type">
              <select value={form.provider_type} onChange={set("provider_type")}>
                {["Cloud","VPS","Hosting","IP Lease","IP / DC","Colocation","Domain","SMTP","SSH/RDP","Other"].map(o => <option key={o}>{o}</option>)}
              </select>
            </Field>
            <Field label="MFA enabled">
              <select value={form.mfa_enabled} onChange={set("mfa_enabled")}>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </Field>
          </div>
          {isSshRdp(form) && (
            <>
              <Field label="Applies to">
                <select value={form.scope} onChange={set("scope")}>
                  <option value="common">Common (all VMs)</option>
                  <option value="specific">Specific VMs only</option>
                </select>
              </Field>
              {form.scope === "specific" && <VmPicker value={form.server_ids} onChange={server_ids => setForm(f => ({ ...f, server_ids }))} />}
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Owner"><input value={form.owner} onChange={set("owner")} placeholder="Rushikesh" /></Field>
            <Field label="Status">
              <select value={form.status} onChange={set("status")}>
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
                <option value="expired">Expired</option>
              </select>
            </Field>
          </div>
          <Field label="Tags (comma-separated)"><input value={form.tags} onChange={set("tags")} placeholder="production, cloud, billing" /></Field>
          <Field label="Notes"><textarea value={form.notes} onChange={set("notes")} rows={2} placeholder="Optional notes..." /></Field>
          <div className="flex justify-end gap-2.5 border-t border-border pt-2">
            <button type="button" onClick={onClose} className="cursor-pointer rounded-lg border border-border bg-surface px-5 py-2 text-[13px] font-medium text-foreground hover:bg-muted">Cancel</button>
            <button type="submit" className="cursor-pointer rounded-lg bg-primary px-5 py-2 text-[13px] font-medium text-primary-foreground hover:opacity-90">
              {initial ? "Save changes" : "Add credential"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Field({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  return (
    <div>
      <label className="mb-1 block text-[11px] font-medium text-foreground">{label}</label>
      <div className="text-[13px] [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-border [&_input]:bg-surface [&_input]:px-2.5 [&_input]:py-2 [&_input]:text-[13px] [&_input]:text-foreground [&_input]:outline-none [&_input:focus]:ring-2 [&_input:focus]:ring-ring [&_select]:w-full [&_select]:rounded-lg [&_select]:border [&_select]:border-border [&_select]:bg-surface [&_select]:px-2.5 [&_select]:py-2 [&_select]:text-[13px] [&_select]:text-foreground [&_select]:outline-none [&_select:focus]:ring-1 [&_select:focus]:ring-ring [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:border-border [&_textarea]:bg-surface [&_textarea]:px-2.5 [&_textarea]:py-2 [&_textarea]:text-[13px] [&_textarea]:text-foreground [&_textarea]:outline-none [&_textarea:focus]:ring-1 [&_textarea:focus]:ring-ring [&_textarea]:resize-y">{children}</div>
    </div>
  );
}

// ─── Table columns ────────────────────────────────────────────────────────────

function buildColumns(isAdmin: boolean, setEditCred: (c: Cred) => void, deleteMut: { mutate: (id: number) => void }): SmartTableColumn<Cred>[] {
  return [
    {
      key: "platform",
      header: "Platform",
      render: (cred) => {
        const m = provMeta(cred.provider);
        return (
          <div className="flex items-center gap-2">
            <div className="flex size-[34px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
              {(cred.config.logo_data || cred.config.logo_url)
                ? <img src={cred.config.logo_data || cred.config.logo_url} alt={cred.name} className="size-7 object-contain" onError={e => { (e.target as HTMLImageElement).hidden = true; }} />
                : <span className="text-[11px] font-medium text-muted-foreground">{m.initials}</span>
              }
            </div>
            <div>
              <div className="font-medium text-foreground">{cred.name}</div>
              <div className="text-[11px] text-muted-foreground">{m.type}</div>
            </div>
          </div>
        );
      },
    },
    {
      key: "login_url",
      header: "Login URL",
      render: (cred) => {
        const cfg = cred.config;
        if (isSshRdp(cfg)) return <span style={{ fontSize: 12, color: "#9ca3af" }}>N/A</span>;
        return (
          <div className="flex items-center gap-1">
            <a href={cfg.login_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
              className="block max-w-[130px] truncate text-xs text-info hover:underline">
              {(cfg.login_url ?? "").replace(/^https?:\/\//, "")}
            </a>
            <a href={cfg.login_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="shrink-0 text-muted-foreground hover:text-foreground">
              <ExternalLink className="size-3" />
            </a>
            <div onClick={e => e.stopPropagation()}>
              <CopyBtn value={cfg.login_url} title="Copy URL" small />
            </div>
          </div>
        );
      },
    },
    {
      key: "username",
      header: "Username / email",
      render: (cred) => {
        const cfg = cred.config;
        return (
          <div className="flex items-center gap-1">
            <span className="max-w-[130px] truncate text-xs text-foreground">{cfg.username ?? "—"}</span>
            <div onClick={e => e.stopPropagation()}>
              <CopyBtn value={cfg.username} title="Copy username" small />
            </div>
          </div>
        );
      },
    },
    {
      key: "password",
      header: "Password",
      render: (cred) => (
        <div onClick={e => e.stopPropagation()}>
          <PasswordCell cred={cred} isAdmin={isAdmin} />
        </div>
      ),
    },
    {
      key: "mfa",
      header: "MFA",
      render: (cred) => <MfaBadge enabled={cred.config.mfa_enabled === "true"} />,
    },
    {
      key: "tags",
      header: "Tags",
      render: (cred) => {
        const tags = (cred.config.tags ?? "").split(",").map(t => t.trim()).filter(Boolean);
        return (
          <div className="flex flex-wrap gap-1">
            {tags.slice(0, 2).map(t => <TagBadge key={t} tag={t} />)}
          </div>
        );
      },
    },
    {
      key: "owner",
      header: "Owner",
      render: (cred) => {
        const cfg = cred.config;
        return (
          <div className="flex items-center gap-1">
            <div className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-muted">
              <span className="text-[11px] font-medium text-muted-foreground">{(cfg.owner ?? "?").split(" ").map((w: string) => w[0]).join("").slice(0, 2).toUpperCase()}</span>
            </div>
            <span className="text-xs text-foreground">{(cfg.owner ?? "—").split(" ")[0]}</span>
          </div>
        );
      },
    },
    {
      key: "last_updated",
      header: "Last updated",
      className: "whitespace-nowrap",
      render: (cred) => (
        <span className="text-xs text-muted-foreground">{relativeTime(cred.created_at)}</span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (cred) => (
        <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
          {!isSshRdp(cred.config) && (
            <a href={cred.config.login_url} target="_blank" rel="noreferrer" title="Open login" className="inline-flex rounded-md border border-border bg-surface p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <ExternalLink className="size-3" />
          </a>
          )}
          {isAdmin && (
            <button onClick={() => setEditCred(cred)} title="Edit" className="cursor-pointer rounded-md border border-border bg-surface p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
              <Pencil className="size-3" />
            </button>
          )}
          {isAdmin && (
            <button onClick={async () => { if (await confirmAsync(`Delete ${cred.name}?`)) deleteMut.mutate(cred.id); }} title="Delete"
              className="cursor-pointer rounded-md border border-destructive/30 bg-surface p-1 text-destructive hover:bg-destructive/10">
              <X className="size-3" />
            </button>
          )}
        </div>
      ),
    },
  ];
}

// ─── Main page ────────────────────────────────────────────────────────────────

function ProviderCredentialsPage() {
  const qc = useQueryClient();
  const user = useCurrentUser();
  const isAdmin = user?.role === "admin";

  const [search, setSearch] = useState("");
  const [credType, setCredType] = useState<"all" | "login" | "api">("all");
  const [providerFilter, setProviderFilter] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selected, setSelected] = useState<Cred | null>(null);
  const [editCred, setEditCred] = useState<Cred | null | "new">(null);
  const [page, setPage] = useState(1);
  const listQ = useQuery({
    queryKey: ["provider-creds"],
    queryFn: () => api<{ total: number; limit: number; offset: number; items: Cred[] }>("/api/credentials", { query: { limit: 100, cred_type: "login" } }),
    staleTime: 30_000,
  });

  const items: Cred[] = listQ.data?.items ?? [];

  const createMut = useMutation({
    mutationFn: (d: { name: string; provider: string; config: Record<string, string> }) =>
      api("/api/credentials", { method: "POST", json: { ...d, cred_type: "login" } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["provider-creds"] }); setEditCred(null); toast.success("Credential added"); },
    onError: () => toast.error("Failed to save"),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, ...d }: { id: number; name: string; config: Record<string, string> }) =>
      api(`/api/credentials/${id}`, { method: "PUT", json: d }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["provider-creds"] }); setEditCred(null); toast.success("Credential updated"); },
    onError: () => toast.error("Failed to save"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => api(`/api/credentials/${id}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["provider-creds"] }); setSelected(null); toast.success("Deleted"); },
  });

  // Login creds: have login_url or username/password. API creds: have api_key/token/access_key.
  const isLoginCred = (c: Cred) => !!(c.config.login_url || c.config.username);
  const isApiCred   = (c: Cred) => !!(c.config.api_key || c.config.token || c.config.access_key || c.config.client_id || (!c.config.login_url && !c.config.username));

  // Filters
  const filtered = items.filter(c => {
    const cfg = c.config;
    const q = search.toLowerCase();
    if (q && !c.name.toLowerCase().includes(q) && !c.provider.toLowerCase().includes(q) && !(cfg.username ?? "").toLowerCase().includes(q)) return false;
    if (credType === "login" && !isLoginCred(c)) return false;
    if (credType === "api"   && !isApiCred(c))   return false;
    if (providerFilter && c.provider !== providerFilter) return false;
    if (ownerFilter && (cfg.owner ?? "") !== ownerFilter) return false;
    if (statusFilter === "active" && !c.is_active) return false;
    if (statusFilter === "inactive" && c.is_active) return false;
    return true;
  });

  // KPI stats
  const total = items.length;
  const active = items.filter(c => c.is_active).length;
  const mfaMissing = items.filter(c => c.config.mfa_enabled !== "true").length;
  const updatedThisWeek = items.filter(c => c.created_at && Date.now() - new Date(c.created_at).getTime() < 7 * 86400000).length;

  const owners = [...new Set(items.map(c => c.config.owner).filter(Boolean))];
  const providers = [...new Set(items.map(c => c.provider))];

  const columns = buildColumns(isAdmin, setEditCred, deleteMut);

  function handleSave(data: { name: string; provider: string; config: Record<string, string> }) {
    if (editCred && editCred !== "new") {
      updateMut.mutate({ id: (editCred as Cred).id, name: data.name, config: data.config });
    } else {
      createMut.mutate(data);
    }
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* Main content */}
      <div className="flex-1 overflow-y-auto p-6">
        {/* Header */}
        <PageHeader
          title="Provider credentials"
          description="Secure inventory of cloud provider login URLs, usernames, and protected credentials"
          actions={
            <button onClick={() => setEditCred("new")}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-[13px] font-medium text-primary-foreground hover:opacity-90">
              <Plus className="size-3.5" /> Add credential
            </button>
          }
        />

        {/* Credential type tabs */}
        <div className="mb-4 flex w-fit gap-0.5 rounded-lg bg-muted p-1">
          {([["all", "All credentials"], ["login", "Login credentials"], ["api", "API credentials"]] as [string, string][]).map(([v, l]) => {
            let count: number;
            if (v === "all") count = items.length;
            else if (v === "login") count = items.filter(isLoginCred).length;
            else count = items.filter(isApiCred).length;
            return (
              <button key={v} onClick={() => setCredType(v as "all" | "login" | "api")}
                className={`cursor-pointer rounded-lg px-4 py-2 text-xs font-medium transition-colors ${credType === v ? "bg-surface text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                {l}
                <span className={`ml-1.5 rounded-full px-1.5 py-px text-[11px] font-medium ${credType === v ? "bg-muted text-foreground" : "bg-muted text-foreground/70"}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Filters bar */}
        <div className="mb-4 flex flex-wrap gap-2">
          <div className="relative">
            <Search className="absolute left-[9px] top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search provider..."
              className="w-[200px] rounded-lg border border-border bg-surface py-2 pl-[30px] pr-2.5 text-[13px] text-foreground outline-none focus:ring-1 focus:ring-ring" />
          </div>
          <Sel value={providerFilter} onChange={setProviderFilter} opts={[["", "All providers"], ...providers.map(p => [p, p.charAt(0).toUpperCase() + p.slice(1)] as [string,string])]} />
          <Sel value={ownerFilter} onChange={setOwnerFilter} opts={[["", "All owners"], ...owners.map(o => [o, o] as [string,string])]} />
          <Sel value={statusFilter} onChange={setStatusFilter} opts={[["","All status"],["active","Active"],["inactive","Inactive"]]} />
        </div>

        {/* KPI cards */}
        <div className="mb-5 grid grid-cols-4 gap-3">
          <KpiCard label="Total providers" value={total} sub="All connected" />
          <KpiCard label="Active credentials" value={active} sub={`${total ? Math.round(active/total*100) : 0}% active`} />
          <KpiCard label="MFA missing" value={mfaMissing} sub="Require attention" />
          <KpiCard label="Updated this week" value={updatedThisWeek} sub="Last 7 days" />
        </div>

        {/* Table */}
        <SmartTable
          columns={columns}
          rows={filtered}
          rowKey={(cred) => cred.id}
          mode="client"
          page={page}
          onPageChange={setPage}
          totalItems={filtered.length}
          isLoading={listQ.isLoading}
          onRowClick={(cred) => setSelected(selected?.id === cred.id ? null : cred)}
          rowClassName={(cred) => (selected?.id === cred.id ? "bg-muted" : "")}
          empty={
            <div className="py-16 text-center">
              <Lock className="mx-auto mb-2.5 size-8 text-muted-foreground/40" />
              <p className="text-[13px] text-muted-foreground">No provider credentials added yet</p>
              <button onClick={() => setEditCred("new")} className="mt-3 cursor-pointer rounded-lg bg-primary px-[18px] py-2 text-[13px] font-medium text-primary-foreground hover:opacity-90">Add credential</button>
            </div>
          }
        />
      </div>

      {/* Details drawer */}
      {selected && (
        <DetailsDrawer cred={selected} isAdmin={isAdmin} onClose={() => setSelected(null)} onEdit={c => { setEditCred(c); }} />
      )}

      {/* Add/Edit modal */}
      {editCred && (
        <CredModal initial={editCred === "new" ? null : editCred as Cred} onClose={() => setEditCred(null)} onSave={handleSave} />
      )}
    </div>
  );
}

// ─── Mini helpers ──────────────────────────────────────────────────────────────

function KpiCard({ label, value, sub }: Readonly<{ label: string; value: number; sub: string }>) {
  return (
    <div className="rounded-lg border border-border bg-surface px-4 py-3.5">
      <div className="mb-0.5 text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className="text-2xl font-medium leading-none text-foreground">{value}</div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{sub}</div>
    </div>
  );
}

function Sel({ value, onChange, opts }: Readonly<{ value: string; onChange: (v: string) => void; opts: [string, string][] }>) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)}
      className="cursor-pointer appearance-auto rounded-lg border border-border bg-surface py-2 pl-2.5 pr-7 text-[13px] text-foreground outline-none focus:ring-1 focus:ring-ring">
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}
