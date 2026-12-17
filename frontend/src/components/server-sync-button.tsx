import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CloudDownload, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError, type Server } from "@/lib/api";

export function ServerSyncButton({ server }: Readonly<{ server: Server }>) {
  const queryClient = useQueryClient();
  const refreshInventory = () => {
    queryClient.invalidateQueries({ queryKey: ["servers"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
    queryClient.invalidateQueries({ queryKey: ["resourceMap"] });
  };
  const sync = useMutation({
    mutationFn: () =>
      api<Server>(`/api/servers/${server.id}/sync`, { method: "POST" }),
    onSuccess: (updated) => {
      refreshInventory();
      if (updated.extra?.snapshot_inventory?.state === "error") {
        toast.warning("VM details refreshed; snapshots could not be refreshed");
      } else {
        toast.success(`${updated.name} refreshed`);
      }
    },
    onError: (error: Error) => {
      if (
        error instanceof ApiError &&
        (error.status === 404 || error.status === 410)
      ) {
        refreshInventory();
        toast.info(error.message);
      } else {
        toast.error(error.message);
      }
    },
  });
  const supported =
    server.cloud_id &&
    [
      "aws",
      "gcp",
      "azure",
      "digitalocean",
      "linode",
      "contabo",
      "nutanix",
      "ovh",
      "hivelocity",
    ].includes(server.provider) &&
    !(server.provider === "nutanix" && server.extra?.is_cvm);
  if (!supported) return null;
  const Icon = sync.isPending ? RefreshCw : CloudDownload;
  return (
    <button
      type="button"
      aria-label={`Micro-sync ${server.name}`}
      aria-busy={sync.isPending}
      title="Refresh this server's cloud details and snapshots"
      disabled={sync.isPending}
      onClick={(event) => {
        event.stopPropagation();
        sync.mutate();
      }}
      className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon
        aria-hidden="true"
        className={`size-3 ${sync.isPending ? "animate-spin" : ""}`}
      />
      {sync.isPending ? "Syncing…" : "Micro-sync"}
    </button>
  );
}
