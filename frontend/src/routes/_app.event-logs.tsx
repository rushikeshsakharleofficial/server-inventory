import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useMemo } from "react";
import { api } from "@/lib/api";
import { SmartTable, type SmartTableColumn } from "@/components/SmartTable";
import { PageHeader } from "@/components/ui-bits";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell,
} from "recharts";
import {
  AlertCircle, AlertTriangle, Info, CheckCircle2, Download,
  Search, X, Shield, ScrollText,
  RefreshCw,
} from "lucide-react";

export const Route = createFileRoute("/_app/event-logs")({
  head: () => ({ meta: [{ title: "Event Logs — System Control" }] }),
  component: EventLogsPage,
});

// ─── Types ────────────────────────────────────────────────────────────────────

interface EventLog {
  id: number;
  timestamp: string;
  severity: "info" | "warning" | "error" | "critical";
  source: string | null;
  resource: string | null;
  event: string;
  status: string;
  owner: string | null;
  message: string | null;
  tags: string[];
}

interface StatsOut {
  total: number;
  critical: number;
  warnings: number;
  resolved_today: number;
  by_severity: Record<string, number>;
  by_source: { source: string; count: number }[];
  volume: { hour: string; count: number }[];
}

interface PageResult {
  total: number;
  limit: number;
  offset: number;
  items: EventLog[];
}

// ─── Severity config ──────────────────────────────────────────────────────────

const SEV: Record<string, { cls: string; Icon: typeof Info }> = {
  info:     { cls: "text-info bg-info/10", Icon: Info },
  warning:  { cls: "text-warning bg-warning/10", Icon: AlertTriangle },
  error:    { cls: "text-destructive bg-destructive/10", Icon: AlertCircle },
  critical: { cls: "text-destructive bg-destructive/10", Icon: AlertCircle },
};
const sev = (s: string) => SEV[s] ?? SEV.info;

const STATUS_STYLE: Record<string, string> = {
  open:           "text-destructive bg-destructive/10",
  acknowledged:   "text-warning bg-warning/10",
  investigating:  "text-info bg-info/10",
  resolved:       "text-success bg-success/10",
};
const statusStyle = (s: string) => STATUS_STYLE[s] ?? "text-muted-foreground bg-muted";

const PIE_COLORS = {
  info: "var(--info)",
  warning: "var(--warning)",
  error: "color-mix(in oklab, var(--destructive) 55%, var(--surface))",
  critical: "var(--destructive)",
};

function fmt(ts: string) {
  return new Date(ts).toLocaleString("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).replace(",", "");
}

// ─── KPI card ─────────────────────────────────────────────────────────────────

function KpiCard({ label, value, sub }: Readonly<{
  label: string; value: number | string; sub: string;
}>) {
  return (
    <div className="bg-surface rounded-lg border border-border p-4">
      <div className="text-xs text-muted-foreground mb-0.5">{label}</div>
      <div className="text-3xl font-medium text-foreground tabular-nums">{typeof value === "number" ? value.toLocaleString() : value}</div>
      <div className="text-[11px] text-muted-foreground mt-0.5">{sub}</div>
    </div>
  );
}

// ─── Severity pill ────────────────────────────────────────────────────────────

function SevPill({ severity }: Readonly<{ severity: string }>) {
  const s = sev(severity);
  const { Icon } = s;
  return (
    <span className={`pill whitespace-nowrap ${s.cls}`}>
      <Icon className="size-3" />
      {severity.charAt(0).toUpperCase() + severity.slice(1)}
    </span>
  );
}

// ─── Status pill ──────────────────────────────────────────────────────────────

function StatusPillEl({ status }: Readonly<{ status: string }>) {
  const label = status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <span className={`pill whitespace-nowrap ${statusStyle(status)}`}>{label}</span>
  );
}

// ─── Event details panel ──────────────────────────────────────────────────────

function EventDetails({ event, onClose, onUpdate }: Readonly<{
  event: EventLog; onClose: () => void;
  onUpdate: (id: number, status: string) => void;
}>) {
  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center justify-between shrink-0">
        <h3 className="text-xs font-medium text-foreground">Event details</h3>
        <button onClick={onClose} className="p-1 rounded hover:bg-muted transition-colors">
          <X className="size-3.5 text-muted-foreground" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* ID */}
        <div className="space-y-2">
          <Row label="Event ID" value={`evt_${String(event.id).padStart(8, "0")}`} mono />
          <Row label="Resource" value={event.resource ?? "—"} />
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground shrink-0">Severity</span>
            <SevPill severity={event.severity} />
          </div>
          <Row label="Source" value={event.source ?? "—"} />
          <Row label="First seen" value={fmt(event.timestamp)} />
          <Row label="Status" value="">
            <StatusPillEl status={event.status} />
          </Row>
          <Row label="Owner" value={event.owner ?? "—"} />
        </div>

        {/* Description */}
        <div>
          <div className="text-[11px] font-medium text-muted-foreground mb-1.5">Description</div>
          <p className="text-foreground leading-relaxed">{event.event}</p>
        </div>

        {/* Tags */}
        {event.tags.length > 0 && (
          <div>
            <div className="text-[11px] font-medium text-muted-foreground mb-1.5">Tags</div>
            <div className="flex flex-wrap gap-1.5">
              {event.tags.map(t => (
                <span key={t} className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-muted text-muted-foreground">{t}</span>
              ))}
            </div>
          </div>
        )}

        {/* Message */}
        {event.message && (
          <div>
            <div className="text-[11px] font-medium text-muted-foreground mb-1.5">Message</div>
            <pre className="bg-muted text-foreground rounded-lg p-3 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">{event.message}</pre>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="shrink-0 p-3 border-t border-border space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => onUpdate(event.id, "acknowledged")}
            disabled={event.status === "acknowledged" || event.status === "resolved"}
            className="flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-lg border border-border hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Shield style={{ width: 12, height: 12 }} /> Acknowledge
          </button>
          <button
            onClick={() => onUpdate(event.id, "resolved")}
            disabled={event.status === "resolved"}
            className="flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <CheckCircle2 style={{ width: 12, height: 12 }} /> Resolve
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, mono, children }: Readonly<{ label: string; value?: string; mono?: boolean; children?: React.ReactNode }>) {
  return (
    <div className="flex justify-between gap-2 items-start">
      <span className="text-muted-foreground shrink-0">{label}</span>
      {children ?? <span className={`text-foreground text-right ${mono ? "font-mono" : ""}`}>{value}</span>}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

const HOURS_OPTIONS = [
  { label: "Last 24 hours", value: 24 },
  { label: "Last 48 hours", value: 48 },
  { label: "Last 7 days",   value: 168 },
];

const TAB_LABEL: Record<"all" | "alerts" | "audit", string> = {
  all: "All activity",
  alerts: "Alerts",
  audit: "Audit trail",
};

function EventLogsPage() {
  const qc = useQueryClient();
  const [tab, setTab]             = useState<"all" | "alerts" | "audit">("all");
  const [severity, setSeverity]   = useState("");
  const [source, setSource]       = useState("");
  const [status, setStatus]       = useState("");
  const [hours, setHours]         = useState(24);
  const [q, setQ]                 = useState("");
  const [page, setPage]           = useState(1);
  const [pageSize, setPageSize]   = useState(25);
  const [selected, setSelected]   = useState<EventLog | null>(null);

  const statsQ = useQuery({
    queryKey: ["eventStats", hours],
    queryFn: () => api<StatsOut>(`/api/event-logs/stats?hours=${hours}`),
    staleTime: 30_000,
  });

  const listQ = useQuery({
    queryKey: ["eventLogs", severity, source, status, hours, q, page, pageSize, tab],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set("hours", String(hours));
      params.set("limit", String(pageSize));
      params.set("offset", String((page - 1) * pageSize));
      if (severity || (tab === "alerts")) params.set("severity", severity || "critical,error");
      if (source) params.set("source", source);
      if (status) params.set("status", status);
      if (q) params.set("q", q);
      return api<PageResult>(`/api/event-logs?${params}`);
    },
    staleTime: 15_000,
  });

  const updateMut = useMutation({
    mutationFn: ({ id, s }: { id: number; s: string }) =>
      api<EventLog>(`/api/event-logs/${id}`, { method: "PATCH", json: { status: s } }),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ["eventLogs"] });
      qc.invalidateQueries({ queryKey: ["eventStats"] });
      setSelected(prev => prev?.id === updated.id ? updated : prev);
    },
  });

  const stats = statsQ.data;
  const list  = listQ.data;

  const pieData = useMemo(() => {
    if (!stats) return [];
    return Object.entries(stats.by_severity).map(([name, value]) => ({ name, value }));
  }, [stats]);

  const maxSrc = stats?.by_source[0]?.count ?? 1;

  function exportCsv() {
    if (!list) return;
    const rows = [["Timestamp","Severity","Source","Resource","Event","Status","Owner"]];
    list.items.forEach(e => rows.push([fmt(e.timestamp), e.severity, e.source ?? "", e.resource ?? "", e.event, e.status, e.owner ?? ""]));
    const blob = new Blob([rows.map(r => r.join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "event-logs.csv"; a.click();
  }

  const columns: SmartTableColumn<EventLog>[] = [
    { key: "timestamp", header: "Timestamp ↓", className: "font-mono text-muted-foreground whitespace-nowrap", render: ev => fmt(ev.timestamp) },
    { key: "severity", header: "Severity", render: ev => <SevPill severity={ev.severity} /> },
    { key: "source", header: "Source", className: "text-muted-foreground", render: ev => ev.source ?? "—" },
    {
      key: "resource", header: "Resource",
      render: ev => (
        <div className="flex items-center gap-1.5">
          <span className="size-4 rounded flex items-center justify-center bg-muted shrink-0">
            <ScrollText className="size-[9px] text-muted-foreground" />
          </span>
          <span className="text-foreground font-medium">{ev.resource ?? "—"}</span>
        </div>
      ),
    },
    { key: "event", header: "Event", className: "max-w-[220px] truncate", render: ev => ev.event },
    { key: "status", header: "Status", render: ev => <StatusPillEl status={ev.status} /> },
    { key: "owner", header: "Owner", className: "text-muted-foreground", render: ev => ev.owner ?? "—" },
    { key: "menu", header: "", className: "text-muted-foreground text-right", render: () => "⋮" },
  ];

  return (
    <div className="p-6 space-y-5">
      {/* Page header */}
      <PageHeader
        title="Event logs"
        actions={
          <>
            <button onClick={exportCsv} className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-surface border border-border rounded-lg hover:bg-muted transition-colors">
              <Download style={{ width: 13, height: 13 }} /> Export logs
            </button>
            <button onClick={() => { qc.invalidateQueries({ queryKey: ["eventLogs"] }); qc.invalidateQueries({ queryKey: ["eventStats"] }); }}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-surface border border-border rounded-lg hover:bg-muted transition-colors">
              <RefreshCw style={{ width: 13, height: 13 }} />
            </button>
          </>
        }
      />

      {/* Tabs */}
      <div className="flex gap-1 border-b border-border">
        {(["all","alerts","audit"] as const).map(t => (
          <button key={t} onClick={() => { setTab(t); setPage(1); }}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${tab === t ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-4 gap-4">
        <KpiCard label="Total events" value={stats?.total ?? 0} sub={`Last ${hours} hours`} />
        <KpiCard label="Critical" value={stats?.critical ?? 0} sub={`Last ${hours} hours`} />
        <KpiCard label="Warnings" value={stats?.warnings ?? 0} sub={`Last ${hours} hours`} />
        <KpiCard label="Resolved today" value={stats?.resolved_today ?? 0} sub="Since 00:00 UTC" />
      </div>

      {/* Charts row */}
      <div className="grid grid-cols-3 gap-4">
        {/* Volume chart */}
        <div className="col-span-2 bg-surface rounded-lg border border-border p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-medium text-foreground">Activity volume</h2>
            <select value={hours} onChange={e => { setHours(Number(e.target.value)); setPage(1); }}
              className="text-xs border border-border rounded-lg px-3 py-1.5 bg-surface focus:outline-none focus:ring-1 focus:ring-ring">
              {HOURS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <ResponsiveContainer width="100%" height={160}>
            <AreaChart data={stats?.volume ?? []} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
              <defs>
                <linearGradient id="vol" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.15} />
                  <stop offset="95%" stopColor="var(--primary)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="hour" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} interval={3} />
              <YAxis tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)" }} />
              <Area type="monotone" dataKey="count" stroke="var(--primary)" strokeWidth={2} fill="url(#vol)" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Severity breakdown */}
        <div className="bg-surface rounded-lg border border-border p-5">
          <h2 className="text-sm font-medium text-foreground mb-4">Severity breakdown</h2>
          <div className="flex items-center gap-4">
            <PieChart width={110} height={110}>
              <Pie data={pieData} dataKey="value" innerRadius={32} outerRadius={50} strokeWidth={2}>
                {pieData.map(entry => (
                  <Cell key={entry.name} fill={PIE_COLORS[entry.name as keyof typeof PIE_COLORS] ?? "var(--muted-foreground)"} />
                ))}
              </Pie>
            </PieChart>
            <div className="flex-1 space-y-2">
              {pieData.map(entry => {
                const total = pieData.reduce((a, b) => a + b.value, 0) || 1;
                const pct = ((entry.value / total) * 100).toFixed(1);
                return (
                  <div key={entry.name} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full" style={{ background: PIE_COLORS[entry.name as keyof typeof PIE_COLORS] ?? "var(--muted-foreground)" }} />
                      <span className="text-foreground capitalize">{entry.name}</span>
                    </div>
                    <span className="text-muted-foreground">{pct}% ({entry.value.toLocaleString()})</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Main table + detail panel */}
      <div className="flex gap-4">
        <div className="flex-1 min-w-0 flex flex-col gap-3">
          {/* Table header row */}
          <div className="bg-surface rounded-lg border border-border px-5 py-4 flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-sm font-medium text-foreground shrink-0">Recent activity</h2>
            <div className="flex items-center gap-2 flex-wrap">
              {/* Severity filter */}
              <select value={severity} onChange={e => { setSeverity(e.target.value); setPage(1); }}
                className="text-xs border border-border rounded-lg px-2.5 py-1.5 bg-surface focus:outline-none focus:ring-1 focus:ring-ring">
                <option value="">Severity</option>
                <option value="critical">Critical</option>
                <option value="error">Error</option>
                <option value="warning">Warning</option>
                <option value="info">Info</option>
              </select>
              {/* Source filter */}
              <select value={source} onChange={e => { setSource(e.target.value); setPage(1); }}
                className="text-xs border border-border rounded-lg px-2.5 py-1.5 bg-surface focus:outline-none focus:ring-1 focus:ring-ring">
                <option value="">Source</option>
                {(stats?.by_source ?? []).map(s => <option key={s.source} value={s.source}>{s.source}</option>)}
              </select>
              {/* Status filter */}
              <select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}
                className="text-xs border border-border rounded-lg px-2.5 py-1.5 bg-surface focus:outline-none focus:ring-1 focus:ring-ring">
                <option value="">Status</option>
                <option value="open">Open</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="investigating">Investigating</option>
                <option value="resolved">Resolved</option>
              </select>
              {/* Search */}
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3 text-muted-foreground pointer-events-none" />
                <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder="Search events…"
                  className="text-xs border border-border rounded-lg pl-7 pr-3 py-1.5 bg-surface focus:outline-none focus:ring-1 focus:ring-ring w-36" />
              </div>
              <button onClick={exportCsv} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground px-2 py-1.5 border border-border rounded-lg">
                <Download style={{ width: 12, height: 12 }} /> Export
              </button>
            </div>
          </div>

          {/* Table + pagination (SmartTable) */}
          <SmartTable
            columns={columns}
            rows={list?.items ?? []}
            rowKey={ev => ev.id}
            mode="server"
            page={page}
            onPageChange={setPage}
            totalItems={list?.total ?? 0}
            onPageSizeChange={setPageSize}
            isLoading={listQ.isLoading}
            error={listQ.isError ? "Failed to load event logs." : null}
            empty={<div className="px-4 py-8 text-center text-muted-foreground text-xs">No events found.</div>}
            onRowClick={ev => setSelected(selected?.id === ev.id ? null : ev)}
            rowClassName={ev => (selected?.id === ev.id ? "bg-muted" : "")}
          />
        </div>

        {/* Right panel — top sources + event detail */}
        <div className="w-72 shrink-0 flex flex-col gap-4">
          {/* Top sources */}
          <div className="bg-surface rounded-lg border border-border p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-medium text-foreground">Top sources</h3>
              <span className="text-[11px] text-muted-foreground">Top {stats?.by_source.length ?? 0}</span>
            </div>
            <div className="space-y-2.5">
              {(stats?.by_source ?? []).map(s => (
                <div key={s.source} className="flex items-center gap-2.5">
                  <span className="text-[11px] text-foreground w-24 shrink-0 truncate">{s.source}</span>
                  <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full" style={{ width: `${(s.count / maxSrc) * 100}%` }} />
                  </div>
                  <span className="text-[11px] text-muted-foreground w-12 text-right tabular-nums">{s.count.toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Event detail panel */}
          {selected ? (
            <div className="flex-1 bg-surface rounded-lg border border-border overflow-hidden">
              <EventDetails
                event={selected}
                onClose={() => setSelected(null)}
                onUpdate={(id, s) => updateMut.mutate({ id, s })}
              />
            </div>
          ) : (
            <div className="flex-1 bg-surface rounded-lg border border-border flex flex-col items-center justify-center gap-2 p-6 text-center">
              <ScrollText className="size-8 text-muted-foreground/40" />
              <p className="text-xs text-muted-foreground">Click any event row to inspect its full details.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
