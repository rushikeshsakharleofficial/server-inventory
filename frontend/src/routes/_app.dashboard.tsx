import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type Stats, type SyncLog, type Credential, type Page } from "@/lib/api";
import { PageHeader, ProviderBadge, StatusPill } from "@/components/ui-bits";
import { formatDistanceToNow } from "date-fns";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from "recharts";
import {
  RefreshCw, MapPin, List, PlusCircle, Server, Activity, CirclePause, Cloud, ArrowUpRight,
} from "lucide-react";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — System Control" }] }),
  component: Dashboard,
});

const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-surface border border-border rounded-md px-3 py-2 text-xs">
      <div className="font-medium mb-1 text-foreground">{label}</div>
      {payload.map((p: any) => (
        <div key={p.name} className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: p.fill ?? p.color }} />
          <span className="text-muted-foreground">{p.name}:</span>
          <span className="font-mono font-medium text-foreground">{p.value}</span>
        </div>
      ))}
    </div>
  );
};

function KpiCard({
  label, value, hint, icon: Icon, hintClass = "text-muted-foreground",
}: Readonly<{ label: string; value: number | string; hint?: string; icon: typeof Server; hintClass?: string }>) {
  return (
    <div className="dashboard-panel dashboard-kpi bg-surface rounded-xl border border-border p-4 sm:p-5 min-w-0">
      <div className="mb-4 flex items-center justify-between gap-2"><span className="text-xs font-medium text-muted-foreground">{label}</span><span className="dashboard-icon" aria-hidden="true"><Icon className="size-5" /></span></div>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">{value}</span>
        {hint && <span className={`text-xs ${hintClass}`}>{hint}</span>}
      </div>
    </div>
  );
}

// Card wrapper
function DCard({ children, className = "" }: Readonly<{ children: React.ReactNode; className?: string }>) {
  return <div className={`dashboard-panel bg-surface rounded-xl border border-border overflow-hidden min-w-0 ${className}`}>{children}</div>;
}

function CardHeader({ title, right }: Readonly<{ title: string; right?: React.ReactNode }>) {
  return (
    <div className="px-4 sm:px-5 py-3 border-b border-border flex flex-wrap gap-2 items-center justify-between">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {right && <div className="text-xs text-muted-foreground">{right}</div>}
    </div>
  );
}

function Dashboard() {
  const stats = useQuery({ queryKey: ["stats"], queryFn: () => api<Stats>("/api/servers/stats") });
  const logs = useQuery({ queryKey: ["syncLogs", "dash"], queryFn: () => api<SyncLog[]>("/api/sync/logs", { query: { limit: 6 } }) });
  const creds = useQuery({ queryKey: ["creds", "api"], queryFn: () => api<Page<Credential>>("/api/credentials", { query: { limit: 100, cred_type: "api" } }) });

  const data = stats.data;
  const providers = data ? Object.entries(data.by_provider) : [];
  const regions = data ? Object.entries(data.by_region).sort((a, b) => b[1] - a[1]).slice(0, 8) : [];
  const providerChartData = providers.map(([name, count]) => ({ name, count }));
  const total = data?.total ?? 0;
  const running = data?.running ?? 0;
  const stopped = data?.stopped ?? 0;
  const runningPct = total ? ((running / total) * 100).toFixed(1) : "0";
  const stoppedPct = total ? ((stopped / total) * 100).toFixed(1) : "0";
  const activeProviders = creds.data?.items.filter(c => c.is_active).length ?? 0;
  const maxCount = Math.max(0, ...providerChartData.map(d => d.count));
  const largest = providerChartData.find(d => d.count === maxCount)?.name;

  const running_ = logs.data?.find(l => l.status === "running");

  return (
    <div className="dashboard-motion min-w-0 p-3 sm:p-5 lg:p-6 space-y-4 sm:space-y-6">
      <section className="dashboard-hero dashboard-panel relative isolate overflow-hidden rounded-2xl border border-border p-5 sm:p-7">
        <div className="relative z-10 max-w-xl space-y-4">
          <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground"><span className="size-2 rounded-full bg-accent" /> Infrastructure control centre</div>
          <PageHeader title="Fleet overview" />
          <p className="max-w-md text-sm leading-relaxed text-muted-foreground">Monitor your infrastructure, provider distribution and recent synchronisation activity.</p>
          <Link to="/resource-map" className="dashboard-cta inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">Explore resource map <ArrowUpRight className="size-4" /></Link>
        </div>
        <div className="dashboard-scene hidden sm:block" aria-hidden="true">
          <div className="dashboard-platform" />
          <div className="dashboard-rack">
            {[0, 1, 2].map(i => <div key={i} className="dashboard-rack-unit" style={{ "--rack-index": i } as React.CSSProperties}><i /><i /><span /></div>)}
          </div>
        </div>
      </section>

      {/* Sync banner */}
      {running_ && (
        <div className="bg-surface rounded-lg border border-border p-4 flex items-center gap-3">
          <span className="size-4 border-2 border-warning border-t-transparent rounded-full animate-spin shrink-0" />
          <span className="text-sm font-medium text-foreground">Syncing {running_.provider ?? "all providers"}…</span>
        </div>
      )}

      {(stats.isError || creds.isError || logs.isError) && <p role="alert" className="rounded-lg border border-border bg-surface p-3 text-sm text-destructive">Some dashboard data could not be loaded. Please retry or check your connection.</p>}
      {/* KPI Cards */}
      <div className="dashboard-kpi-grid grid grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard label="Total instances" icon={Server} value={stats.isSuccess ? total : "—"} />
        <KpiCard label="Running" icon={Activity} value={stats.isSuccess ? running : "—"} hint={stats.isSuccess ? `${runningPct}% of fleet` : undefined} hintClass="text-success" />
        <KpiCard label="Stopped" icon={CirclePause} value={stats.isSuccess ? stopped : "—"} hint={stats.isSuccess ? `${stoppedPct}% of fleet` : undefined} />
        <KpiCard label="Connected providers" icon={Cloud} value={creds.isSuccess ? activeProviders : "—"} hint={creds.isSuccess ? `${creds.data?.total ?? 0} total` : undefined} />
      </div>

      {/* Main chart */}
      <DCard>
        <CardHeader title="Servers by provider" />
        <div className="p-3 sm:p-5 h-64 sm:h-80 lg:h-96 min-w-0">
          {providerChartData.length === 0 ? (
            <p className="text-xs text-muted-foreground">No data yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={providerChartData} barCategoryGap="40%" margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }} axisLine={false} tickLine={false} width={28} />
                <Tooltip content={<CustomTooltip />} cursor={{ fill: "var(--color-muted)" }} />
                <Bar dataKey="count" name="Servers" maxBarSize={48} fill="var(--color-muted-foreground)" radius={[6, 6, 0, 0]} isAnimationActive={false}
                  label={{ position: "top", fontSize: 11, fill: "var(--color-foreground)", fontWeight: 500 }}>
                  {providerChartData.map(entry => (
                    <Cell key={entry.name} fill={entry.name === largest ? "var(--color-accent)" : "var(--color-muted-foreground)"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </DCard>

      {/* Regions + quick actions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top regions */}
        <DCard>
          <CardHeader title="Top regions" />
          <div className="space-y-3 p-4">
            {regions.length === 0 && <p className="text-xs text-muted-foreground">No data yet.</p>}
            {regions.map(([r, c]) => (
              <div key={r} className="space-y-2">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-mono text-muted-foreground break-all">{r}</span>
                  <span className="font-mono font-medium text-foreground tabular-nums">{c}</span>
                </div>
                <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="dashboard-meter h-full rounded-full bg-accent" style={{ width: `${regions[0]?.[1] ? (c / regions[0][1]) * 100 : 0}%` }} />
                </div>
              </div>
            ))}
            <div className="pt-2 border-t border-border">
              <Link to="/servers" className="text-xs text-muted-foreground transition-colors hover:text-foreground">
                View servers
              </Link>
            </div>
          </div>
        </DCard>

        {/* Quick actions */}
        <DCard>
          <CardHeader title="Quick actions" />
          <div className="space-y-1 p-2">
            {[
              { icon: RefreshCw, label: "Sync providers", to: "/sync" },
              { icon: PlusCircle, label: "Add provider", to: "/cloud-providers" },
              { icon: MapPin, label: "Resource map", to: "/resource-map" },
              { icon: List, label: "View all servers", to: "/servers" },
            ].map(({ icon: Icon, label, to }) => (
              <Link key={label} to={to}
                className="group flex min-h-11 items-center gap-3 rounded-lg px-3 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                <Icon className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
                <span className="text-sm text-foreground">{label}</span>
              </Link>
            ))}
          </div>
        </DCard>
      </div>

      {/* Recent sync activity */}
      <DCard>
        <CardHeader title="Recent sync activity" right={`Last ${logs.data?.length ?? 0} jobs`} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left">
            <thead className="border-b border-border">
              <tr>
                {["Provider", "Status", "Added", "Updated", "Started", "Error"].map(h => (
                  <th key={h} className="px-4 py-2 th-label">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(logs.data ?? []).map(l => (
                <tr key={l.id} className="text-sm hover:bg-muted/50 transition-colors">
                  <td className="px-4 py-2"><ProviderBadge provider={l.provider ?? "all"} /></td>
                  <td className="px-4 py-2"><StatusPill status={l.status} /></td>
                  <td className="px-4 py-2 font-mono text-xs text-muted-foreground tabular-nums">{l.servers_added}</td>
                  <td className="px-4 py-2 font-mono text-xs text-muted-foreground tabular-nums">{l.servers_updated}</td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">
                    {l.started_at ? formatDistanceToNow(new Date(l.started_at), { addSuffix: true }) : "—"}
                  </td>
                  <td className="px-4 py-2 text-xs text-destructive max-w-xs truncate">
                    {l.error_message ? l.error_message : <span className="text-muted-foreground">—</span>}
                  </td>
                </tr>
              ))}
              {logs.data?.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-muted-foreground">
                    No sync runs yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-border py-3 text-center">
          <Link to="/sync" className="text-xs text-muted-foreground transition-colors hover:text-foreground">
            View full sync history
          </Link>
        </div>
      </DCard>
    </div>
  );
}
