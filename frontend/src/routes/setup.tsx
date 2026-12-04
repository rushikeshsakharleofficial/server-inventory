import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, KeyRound, Server, User, UserCog } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { api, tokenStore, userStore, type LoginResponse } from "@/lib/api";
import { toast } from "sonner";

type SetupStatus = {
  requires_setup: boolean;
};

export const Route = createFileRoute("/setup")({
  head: () => ({ meta: [{ title: "Initial Setup — System Control" }] }),
  component: SetupPage,
});

function SetupPage() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [ready, setReady] = useState(false);
  const [username, setUsername] = useState("admin");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function checkStatus() {
      try {
        const status = await api<SetupStatus>("/api/setup/status");
        if (!active) return;
        if (!status.requires_setup) {
          navigate({ to: tokenStore.get() ? "/dashboard" : "/login" });
          return;
        }
        setReady(true);
      } catch (err) {
        if (!active) return;
        setError((err as Error).message);
      } finally {
        if (active) setChecking(false);
      }
    }
    void checkStatus();
    return () => {
      active = false;
    };
  }, [navigate]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api<LoginResponse>("/api/setup/bootstrap", {
        method: "POST",
        json: {
          username,
          full_name: fullName || null,
          password,
        },
      });
      userStore.set({
        username: res.username ?? username,
        full_name: res.full_name,
        role: res.role ?? "admin",
      });
      toast.success("Administrator account created");
      navigate({ to: "/dashboard" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  let statusMessage: string | null = null;
  if (checking) {
    statusMessage = "Checking setup status…";
  } else if (!ready) {
    statusMessage = "Setup is not available for this instance";
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Server className="size-5" />
          </div>
          <h1 className="text-2xl font-semibold text-foreground">Initial administrator setup</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Create the first operator account for this instance
          </p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-8">
          {statusMessage ? (
            <div className="text-sm text-muted-foreground">{statusMessage}</div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              {error && (
                <div className="flex items-start gap-2.5 rounded-lg bg-destructive/10 px-3 py-2.5 text-destructive">
                  <AlertCircle className="mt-px size-4 shrink-0" />
                  <span className="text-xs leading-normal">{error}</span>
                </div>
              )}

              <Field
                label="Admin username"
                icon={<User className="h-4 w-4" />}
                value={username}
                onChange={setUsername}
                autoComplete="username"
              />

              <Field
                label="Full name"
                icon={<UserCog className="h-4 w-4" />}
                value={fullName}
                onChange={setFullName}
                autoComplete="name"
                required={false}
              />

              <Field
                label="Password"
                icon={<KeyRound className="h-4 w-4" />}
                value={password}
                onChange={setPassword}
                type="password"
                autoComplete="new-password"
              />

              <Field
                label="Confirm password"
                icon={<KeyRound className="h-4 w-4" />}
                value={confirmPassword}
                onChange={setConfirmPassword}
                type="password"
                autoComplete="new-password"
              />

              <div className="rounded-lg border border-border bg-muted px-3.5 py-3">
                <div className="text-xs font-medium text-foreground">Password policy</div>
                <div className="mt-1 text-xs leading-5 text-muted-foreground">
                  Use at least 10 characters. Avoid common passwords like admin, password, or Admin@1234.
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? "Creating admin…" : "Create administrator"}
              </button>
            </form>
          )}
        </div>
      </div>
      <Toaster position="top-right" richColors />
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  icon,
  type = "text",
  autoComplete,
  required = true,
}: Readonly<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  icon: ReactNode;
  type?: string;
  autoComplete?: string;
  required?: boolean;
}>) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
          {icon}
        </span>
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          required={required}
          className="h-11 w-full rounded-lg border border-border bg-surface pl-10 pr-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
    </div>
  );
}
