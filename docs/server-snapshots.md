# Server snapshot inventory

Run a cloud sync, then open **Servers → Show snapshots** beside a VM. Snapshots
expand beneath the VM without changing server selection, counts, or pagination.
Several VMs can stay expanded at once. Opening the tree reads cached inventory;
it does not call the provider.

Use **Micro-sync** in a server's Actions column to refresh just that server's
cloud details and snapshots. This runs only when clicked; opening a snapshot
tree does not start it. Each button has its own loading state, and repeated
requests for the same server are rejected while it is syncing. The request has
a 60-second overall limit. Users need the existing `servers:sync` permission.
SSH sync remains a separate action.

Only resources that still exist are kept after a successful sync. Snapshot lists
replace the previous inventory, including clearing it when no snapshots remain;
existing snapshots are not removed merely because they are old. A complete full
sync removes missing VMs owned by that source credential, including an empty
provider inventory. Partial responses and provider failures never trigger VM
cleanup. Micro-sync also removes a VM from inventory when its primary resource
lookup confirms it no longer exists; the list refreshes immediately. These
operations remove local inventory records, not cloud resources. Servers confirmed
by a newer concurrent sync are protected from an older sync's cleanup.

Micro-sync uses the server's recorded source credential and provider resource ID.
It never discovers other servers, prunes inventory, or falls back to an account
scan. Scheduled full syncs continue covering all servers, including those that
were manually refreshed. A legacy server without a source association requires
one full sync first when multiple provider credentials exist.

Targeted Nutanix snapshot retrieval uses the Prism v4 Data Protection API's VM-ID
filter. Azure uses Resource Graph to find snapshots for the attached disks across
resource groups, so results follow Resource Graph's indexing delay and require
Resource Graph query access. If either targeted API is unavailable, VM details
still update and the previous snapshot cache is retained for the full sync.

The tree shows snapshot names, VM or disk type, provider status, creation time,
available size, and source disk. Disk snapshot sizes from AWS, GCP, and Azure are
the source disk capacity, not the snapshot's billed or exclusive storage usage.
Times use the browser's local timezone. Missing sizes and dates are not inferred.

## Provider coverage

| Provider | Inventory shown |
| --- | --- |
| AWS | EBS snapshots of currently attached instance volumes |
| GCP | Snapshots of currently attached zonal and regional persistent disks |
| Azure | Snapshots of currently attached managed OS and data disks |
| DigitalOcean | Droplet snapshots and snapshots of attached volumes |
| Nutanix | VM recovery points visible to the configured Prism Central |
| Linode | Current and in-progress manual snapshots from the backups API |
| Contabo | Instance snapshots |
| OVH VPS | The VPS snapshot, when present |

Physical and custom servers, Nutanix CVMs, and unsupported resource types display
**Snapshots unavailable**. OVH's Public Cloud snapshot API returns images without
source VM identifiers, so those snapshots cannot safely be assigned to a VM with
the existing integration. Snapshots of detached or deleted disks are not assigned
to a VM. Azure and GCP additionally check the disk's unique identity to avoid
assigning snapshots of a deleted disk to a new disk with the same name.

## Credentials and sync behavior

Snapshot retrieval uses the same active API credential as server discovery and
needs provider read permissions for instances, snapshots, and attached disks or
volumes. Nutanix needs access to `vm_recovery_points/list`. No create, delete, or
restore permissions are used.

Snapshot retrieval happens after server updates have committed. API failures,
timeouts, or denied permissions generate a sync warning; they do not undo server
updates. A failed retrieval retains the last successful inventory from the same
credential and displays **Last sync failed**. A successful empty result clears
old snapshots and displays **No snapshots**. Servers awaiting their first fetch
display **Not synced yet**. Changing the source credential clears the previous
credential's cache.

The inventory lives in the reserved `Server.extra.snapshot_inventory` JSON field,
including retrieval state, source credential ID, timestamps, and normalized
snapshots. Ordinary metadata updates preserve that field under a row lock.
Snapshot writes reload and lock each batch and reject older concurrent results.
The existing server API and sync-completion WebSocket refresh deliver the result;
no database migration or new API route is needed.

Snapshot viewing is read-only. This feature does not create, restore, delete, or
export snapshots, or include third-party backup products.
