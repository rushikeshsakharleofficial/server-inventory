import {
  type ReactNode,
  type CSSProperties,
  useState,
  useRef,
  useEffect,
} from "react";
import { ChevronDown, Check } from "lucide-react";

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = "— select —",
  className = "",
  size = "md",
}: Readonly<{
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label?: string }[];
  placeholder?: string;
  className?: string;
  size?: "md" | "sm";
}>) {
  const pad = size === "sm" ? "px-2 py-1 text-xs" : "px-3 py-2 text-sm";
  const optPad = size === "sm" ? "px-2 py-1 text-xs" : "px-3 py-2 text-sm";
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [dropStyle, setDropStyle] = useState<{
    top: number;
    left: number;
    width: number;
  }>({ top: 0, left: 0, width: 0 });
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    function close(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function handleOpen() {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setDropStyle({
        top: r.bottom + window.scrollY + 4,
        left: r.left + window.scrollX,
        width: r.width,
      });
    }
    setOpen((o) => !o);
  }

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        ref={btnRef}
        type="button"
        onClick={handleOpen}
        className={`w-full flex items-center justify-between ${pad} bg-background border border-border ${size === "sm" ? "rounded-full" : "rounded-md"} hover:border-muted-foreground/50 transition-colors focus:outline-none focus:ring-1 focus:ring-ring`}
      >
        <span
          className={selected ? "text-foreground" : "text-muted-foreground"}
        >
          {selected?.label ?? selected?.value ?? placeholder}
        </span>
        <ChevronDown
          className={`size-3.5 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div
          style={{
            position: "fixed",
            top: dropStyle.top,
            left: dropStyle.left,
            width: dropStyle.width,
            zIndex: 9999,
          }}
          className="bg-background border border-border rounded-md shadow-lg overflow-hidden"
        >
          {!value && (
            <div className={`${optPad} text-muted-foreground`}>
              {placeholder}
            </div>
          )}
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
              className={`w-full flex items-center justify-between ${optPad} hover:bg-muted transition-colors text-left ${value === o.value ? "text-primary font-medium" : "text-foreground"}`}
            >
              {o.label ?? o.value}
              {value === o.value && <Check className="size-3.5 text-primary" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: Readonly<{
  title: string;
  description?: string;
  actions?: ReactNode;
}>) {
  return (
    <div className="flex items-start justify-between mb-6">
      <div>
        <h1 className="text-xl font-medium leading-tight">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-2 ml-4 shrink-0">{actions}</div>
      )}
    </div>
  );
}

export function Card({
  children,
  className = "",
  style,
}: Readonly<{
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}>) {
  return (
    <div
      className={`bg-surface border border-border rounded-lg ${className}`}
      style={style}
    >
      {children}
    </div>
  );
}

const STATUS_STYLES: Record<string, string> = {
  running: "bg-emerald-50 text-emerald-700",
  online: "bg-emerald-50 text-emerald-700",
  active: "bg-emerald-50 text-emerald-700",
  healthy: "bg-emerald-50 text-emerald-700",
  available: "bg-emerald-50 text-emerald-700",
  ready: "bg-emerald-50 text-emerald-700",
  in_use: "bg-emerald-50 text-emerald-700",
  syncing: "bg-amber-50 text-amber-700",
  pending: "bg-amber-50 text-amber-700",
  starting: "bg-amber-50 text-amber-700",
  rebooting: "bg-amber-50 text-amber-700",
  creating: "bg-amber-50 text-amber-700",
  stopped: "bg-zinc-100 text-zinc-600",
  off: "bg-zinc-100 text-zinc-600",
  inactive: "bg-zinc-100 text-zinc-600",
  unknown: "bg-zinc-100 text-zinc-600",
  failed: "bg-red-50 text-red-700",
  error: "bg-red-50 text-red-700",
};
const DOT_STYLES: Record<string, string> = {
  running: "bg-emerald-500",
  online: "bg-emerald-500",
  active: "bg-emerald-500",
  healthy: "bg-emerald-500",
  available: "bg-emerald-500",
  ready: "bg-emerald-500",
  in_use: "bg-emerald-500",
  syncing: "bg-amber-500",
  pending: "bg-amber-500",
  starting: "bg-amber-500",
  rebooting: "bg-amber-500",
  creating: "bg-amber-500",
  stopped: "bg-zinc-400",
  off: "bg-zinc-400",
  inactive: "bg-zinc-400",
  unknown: "bg-zinc-400",
  failed: "bg-red-500",
  error: "bg-red-500",
};

export function StatusPill({ status }: Readonly<{ status: string }>) {
  const key = (status || "unknown").toLowerCase();
  const cls = STATUS_STYLES[key] ?? "bg-zinc-100 text-zinc-600";
  const dot = DOT_STYLES[key] ?? "bg-zinc-400";
  const pulse = [
    "syncing",
    "pending",
    "starting",
    "creating",
    "rebooting",
  ].includes(key);
  return (
    <span className={`pill ${cls}`}>
      <span
        className={`size-1.5 rounded-full ${dot} ${pulse ? "animate-pulse" : ""}`}
      />
      {(status || "unknown").charAt(0).toUpperCase() + (status || "unknown").slice(1).replace(/_/g, " ")}
    </span>
  );
}

const PROVIDER_COLORS: Record<string, string> = {
  aws: "text-orange-600",
  gcp: "text-blue-600",
  azure: "text-sky-600",
  digitalocean: "text-blue-500",
  do: "text-blue-500",
  linode: "text-green-600",
  ovh: "text-indigo-600",
  hivelocity: "text-amber-600",
  cloudflare: "text-orange-500",
  contabo: "text-purple-600",
  nutanix: "text-blue-700",
};

export const PROVIDER_LOGOS: Record<string, string> = {
  aws: "/providers/aws.svg",
  gcp: "/providers/gcp.svg",
  azure: "/providers/azure.png",
  digitalocean: "/providers/digitalocean.png",
  linode: "/providers/linode.png",
  ovh: "/providers/ovh.png",
  hivelocity: "/providers/hivelocity.png",
  cloudflare: "/providers/cloudflare.svg",
  contabo: "/providers/contabo.svg",
  nutanix: "/providers/nutanix.svg",
  "generic-dns": "/providers/generic-dns.svg",
};

export function ProviderBadge({ provider }: Readonly<{ provider: string }>) {
  const p = (provider || "").toLowerCase();
  const logo = PROVIDER_LOGOS[p];
  let short: string;
  if (p === "digitalocean") {
    short = "DO";
  } else if (p === "kubernetes") {
    short = "K8S";
  } else {
    short = p.slice(0, 3).toUpperCase();
  }
  const color = PROVIDER_COLORS[p] ?? "text-zinc-600";
  return (
    <div className="flex items-center gap-2">
      {logo ? (
        <img
          src={logo}
          alt={provider}
          className="size-5 object-contain rounded-sm"
        />
      ) : (
        <div
          className={`size-5 bg-secondary rounded-sm flex items-center justify-center text-[9px] font-medium ${color}`}
        >
          {short}
        </div>
      )}
      <span className="text-sm text-muted-foreground">{provider || "—"}</span>
    </div>
  );
}

const OS_META: Record<
  string,
  { logo: string; color: string; bg: string; label: string }
> = {
  ubuntu: {
    bg: "bg-orange-50",
    color: "text-orange-700",
    logo: "/os/ubuntu.svg",
    label: "Ubuntu",
  },
  debian: {
    bg: "bg-rose-50",
    color: "text-rose-700",
    logo: "https://cdn.simpleicons.org/debian/A80030",
    label: "Debian",
  },
  centos: {
    bg: "bg-purple-50",
    color: "text-purple-700",
    logo: "https://cdn.simpleicons.org/centos/262577",
    label: "CentOS",
  },
  rocky: {
    bg: "bg-green-50",
    color: "text-green-700",
    logo: "https://cdn.simpleicons.org/rockylinux/10B981",
    label: "Rocky Linux",
  },
  alma: {
    bg: "bg-blue-50",
    color: "text-blue-700",
    logo: "https://cdn.simpleicons.org/almalinux/1B5299",
    label: "AlmaLinux",
  },
  fedora: {
    bg: "bg-blue-50",
    color: "text-blue-700",
    logo: "https://cdn.simpleicons.org/fedora/3C6EB4",
    label: "Fedora",
  },
  arch: {
    bg: "bg-sky-50",
    color: "text-sky-700",
    logo: "https://cdn.simpleicons.org/archlinux/1793D1",
    label: "Arch Linux",
  },
  redhat: {
    bg: "bg-rose-50",
    color: "text-rose-700",
    logo: "/os/redhat.svg",
    label: "Red Hat",
  },
  freebsd: {
    bg: "bg-amber-50",
    color: "text-amber-800",
    logo: "https://cdn.simpleicons.org/freebsd/AB2B28",
    label: "FreeBSD",
  },
  windows: {
    bg: "bg-sky-50",
    color: "text-sky-700",
    logo: "https://cdn.simpleicons.org/windows/00A4EF",
    label: "Windows",
  },
  coreos: {
    bg: "bg-stone-50",
    color: "text-stone-700",
    logo: "https://cdn.simpleicons.org/coreos/595959",
    label: "CoreOS",
  },
  suse: {
    bg: "bg-emerald-50",
    color: "text-emerald-700",
    logo: "/os/suse.svg",
    label: "SUSE",
  },
  linux: {
    bg: "bg-muted",
    color: "text-foreground",
    logo: "/os/linux.svg",
    label: "Linux",
  },
};

function _osKey(os: string): string {
  const l = os.toLowerCase();
  if (l.includes("ubuntu")) return "ubuntu";
  if (l.includes("debian")) return "debian";
  if (l.includes("centos")) return "centos";
  if (l.includes("rocky")) return "rocky";
  if (l.includes("alma")) return "alma";
  if (l.includes("fedora")) return "fedora";
  if (l.includes("arch")) return "arch";
  if (l.includes("redhat") || l.includes("rhel")) return "redhat";
  if (l.includes("freebsd")) return "freebsd";
  if (l.includes("windows") || l.includes("win")) return "windows";
  if (l.includes("coreos")) return "coreos";
  if (l.includes("suse")) return "suse";
  if (l.includes("linux") || l.includes("unix")) return "linux";
  return "";
}

function _osVersion(os: string): string {
  const m = /(\d+(?:\.\d+)*)/.exec(os);
  return m ? m[1] : "";
}

export function OsBadge({ os }: Readonly<{ os: string | null | undefined }>) {
  if (!os) return <span className="text-muted-foreground text-xs">—</span>;
  const key = _osKey(os);
  const meta = key ? OS_META[key] : null;
  const version = _osVersion(os);
  const label = meta ? [meta.label, version].filter(Boolean).join(" ") : os;
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium px-2 py-0.5 rounded-full border ${
        meta
          ? `${meta.bg} ${meta.color} border-current/20`
          : "bg-muted text-muted-foreground border-border"
      }`}
    >
      {meta && <img src={meta.logo} alt={key} className="size-3 shrink-0" />}
      {label}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: Readonly<{
  title: string;
  description?: string;
  action?: ReactNode;
}>) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center px-6">
      <div className="size-12 rounded-full bg-muted flex items-center justify-center mb-4">
        <svg
          className="size-5 text-muted-foreground"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0H4"
          />
        </svg>
      </div>
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {description && (
        <p className="text-xs text-muted-foreground mt-1.5 max-w-xs leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}


/**
 * Shared modal overlay. The backdrop carries NO interaction attributes
 * (no onClick/role/tabIndex/onKeyDown) — a div can't satisfy both
 * "non-native interactive element needs a role" and "don't use ARIA role
 * instead of a native element" at once, so dismissal lives entirely in
 * document-level listeners instead, mirroring CustomSelect's own
 * outside-click pattern above. This is deliberate: don't add onClick back
 * onto the backdrop or its content panel.
 */
export function Modal({
  onClose,
  children,
  closeOnOutsideClick = true,
  dismissible = true,
  className = "bg-background border border-border rounded-lg p-5 w-full max-w-sm shadow-lg",
  backdropClassName = "fixed inset-0 z-50 flex items-center justify-center bg-black/50",
}: Readonly<{
  onClose: () => void;
  children: ReactNode;
  /** Set false for dialogs that should only close via an explicit action (e.g. Cancel button), not backdrop/Escape. */
  closeOnOutsideClick?: boolean;
  /** Set false to disable all dismissal (e.g. while a mutation is in flight). */
  dismissible?: boolean;
  className?: string;
  /** Override the backdrop's own classes (e.g. to add) — must keep "fixed inset-0" positioning. */
  backdropClassName?: string;
}>) {
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dismissible) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    function onMouseDown(e: MouseEvent) {
      if (
        closeOnOutsideClick &&
        contentRef.current &&
        !contentRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [onClose, closeOnOutsideClick, dismissible]);

  useEffect(() => {
    contentRef.current?.querySelector<HTMLElement>("input,select,textarea,button")?.focus();
  }, []);

  return (
    <div className={backdropClassName}>
      <div ref={contentRef} className={className}>
        {children}
      </div>
    </div>
  );
}

type ConfirmRequest = { message: string; resolve: (ok: boolean) => void };
let _confirmRequest: ((req: ConfirmRequest) => void) | null = null;

/** In-app replacement for window.confirm() — renders a dashboard dialog instead of a browser popup. */
export function confirmAsync(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!_confirmRequest) {
      resolve(globalThis.confirm(message));
      return;
    }
    _confirmRequest({ message, resolve });
  });
}

export function ConfirmDialogHost() {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  useEffect(() => {
    _confirmRequest = setReq;
    return () => {
      _confirmRequest = null;
    };
  }, []);
  if (!req) return null;
  const close = (ok: boolean) => {
    req.resolve(ok);
    setReq(null);
  };
  return (
    <Modal
      onClose={() => close(false)}
      className="bg-background border border-border rounded-lg p-5 w-full max-w-sm shadow-lg space-y-4"
    >
      <p className="text-sm">{req.message}</p>
      <div className="flex justify-end gap-2">
        <button
          onClick={() => close(false)}
          className="px-3 py-1.5 text-sm border border-border rounded-md hover:bg-muted"
        >
          Cancel
        </button>
        <button
          onClick={() => close(true)}
          className="px-3 py-1.5 text-sm bg-primary text-primary-foreground rounded-md hover:opacity-90"
        >
          Confirm
        </button>
      </div>
    </Modal>
  );
}
