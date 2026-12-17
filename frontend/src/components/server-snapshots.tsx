import { ChevronDown, ChevronRight, Camera, HardDrive } from "lucide-react";
import type { Server } from "@/lib/api";

function snapshotsAvailable(server: Server): boolean {
  if (
    !server.cloud_id ||
    server.extra?.snapshot_inventory?.state === "unsupported"
  )
    return false;
  if (server.provider === "nutanix" && server.extra?.is_cvm) return false;
  if (server.provider === "ovh") return server.extra?.type === "vps";
  return [
    "aws",
    "gcp",
    "azure",
    "digitalocean",
    "linode",
    "contabo",
    "nutanix",
  ].includes(server.provider);
}

export function ServerSnapshotButton({
  server,
  expanded,
  onToggle,
}: Readonly<{
  server: Server;
  expanded: boolean;
  onToggle: () => void;
}>) {
  if (!snapshotsAvailable(server)) {
    return (
      <span
        className="text-[11px] text-muted-foreground"
        title={server.extra?.snapshot_inventory?.error ?? undefined}
      >
        Snapshots unavailable
      </span>
    );
  }
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-label={`${expanded ? "Hide" : "Show"} snapshots for ${server.name}`}
      aria-expanded={expanded}
      aria-controls={`server-snapshots-${server.id}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className="mt-1 inline-flex items-center gap-1 self-start rounded text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Chevron className="size-3" aria-hidden="true" />
      {expanded ? "Hide snapshots" : "Show snapshots"}
    </button>
  );
}

function snapshotDate(value: string | null): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

export function ServerSnapshotTree({ server }: Readonly<{ server: Server }>) {
  const inventory = server.extra?.snapshot_inventory;
  const unavailable = !snapshotsAvailable(server);
  return (
    <section
      id={`server-snapshots-${server.id}`}
      aria-label={`Snapshots for ${server.name}`}
      className="bg-muted/20 px-5 py-3 text-xs"
    >
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">Snapshots · {server.name}</span>
        {inventory?.last_synced && (
          <span className="text-muted-foreground">
            Last synced {snapshotDate(inventory.last_synced)}
          </span>
        )}
      </div>
      {unavailable ? (
        <p className="text-muted-foreground">
          Snapshots unavailable. {inventory?.error}
        </p>
      ) : (
        <>
          {inventory?.state === "error" && (
            <p
              role="status"
              className="mb-2 text-amber-600 dark:text-amber-400"
            >
              Last sync failed. {inventory.error}{" "}
              {inventory.last_synced
                ? "Showing the last successful inventory."
                : "Use Micro-sync or wait for the next scheduled sync to retry."}
            </p>
          )}
          {!inventory || inventory.state === "not_synced" ? (
            <p className="text-muted-foreground">
              Not synced yet. Use Micro-sync or wait for the next scheduled
              sync.
            </p>
          ) : inventory.state === "ready" && inventory.items.length === 0 ? (
            <p className="text-muted-foreground">No snapshots.</p>
          ) : null}
          {inventory && inventory.items.length > 0 && (
            <ul
              aria-label={`Snapshot inventory for ${server.name}`}
              className="ml-2 max-h-80 space-y-3 overflow-y-auto border-l border-border pl-5"
            >
              {inventory.items.map((snapshot) => {
                const Icon = snapshot.kind === "disk" ? HardDrive : Camera;
                return (
                  <li
                    key={`${snapshot.id}:${snapshot.source_disk_id ?? ""}`}
                    className="relative before:absolute before:-left-5 before:top-2 before:w-3 before:border-t before:border-border"
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Icon className="size-3" aria-hidden="true" />
                        {snapshot.name}
                      </span>
                      <span className="text-muted-foreground">
                        {snapshot.kind === "disk"
                          ? "Disk snapshot"
                          : "VM snapshot"}
                      </span>
                      <span className="rounded border border-border px-1.5 py-0.5">
                        {snapshot.status}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                      <span>Created: {snapshotDate(snapshot.created_at)}</span>
                      {snapshot.size_gb != null && (
                        <span>
                          {snapshot.kind === "disk" ? "Disk size" : "Size"}:{" "}
                          {snapshot.size_gb.toLocaleString(undefined, {
                            maximumFractionDigits: 2,
                          })}{" "}
                          GiB
                        </span>
                      )}
                      {snapshot.source_disk_id && (
                        <span>
                          Source disk:{" "}
                          {snapshot.source_disk_name
                            ? `${snapshot.source_disk_name} (${snapshot.source_disk_id})`
                            : snapshot.source_disk_id}
                        </span>
                      )}
                      <span className="font-mono">{snapshot.id}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
