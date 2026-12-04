import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { api, API_BASE, userStore, type LoginResponse } from "@/lib/api";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { AlertCircle, Eye, EyeOff, Lock, Server, User } from "lucide-react";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: "Sign in — System Control" }] }),
  component: LoginPage,
});

type SetupStatus = { requires_setup: boolean };

function LoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkingSetup, setCheckingSetup] = useState(true);

  useEffect(() => {
    let active = true;
    async function checkSetup() {
      try {
        const status = await api<SetupStatus>("/api/setup/status");
        if (!active) return;
        if (status.requires_setup) {
          navigate({ to: "/setup" });
          return;
        }
      } catch {
        // Show the form but say why: a failed check can hide a fresh install's setup page.
        if (active) setError(`Cannot reach the API at ${API_BASE}. Check the port is open and this address is in ALLOWED_ORIGINS.`);
      } finally {
        if (active) setCheckingSetup(false);
      }
    }
    void checkSetup();
    return () => {
      active = false;
    };
  }, [navigate]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      if (mfaToken) {
        const res = await api<LoginResponse>("/api/auth/mfa/verify", {
          method: "POST",
          json: { mfa_token: mfaToken, code },
        });
        finalize(res);
      } else {
        const form = new URLSearchParams();
        form.append("username", username);
        form.append("password", password);
        form.append("remember_me", rememberMe ? "true" : "false");
        const res = await fetch(`${API_BASE}/api/auth/login`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "sic" },
          body: form,
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || "Login failed");
        }
        const data = (await res.json()) as LoginResponse;
        if (data.mfa_required && data.mfa_token) {
          setMfaToken(data.mfa_token);
          toast.info("Enter your authenticator code");
        } else {
          finalize(data);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function finalize(res: LoginResponse) {
    userStore.set({ username: res.username ?? username, full_name: res.full_name, role: res.role ?? "read" });
    toast.success("Signed in");
    navigate({ to: "/dashboard" });
  }

  let submitLabel: string;
  if (loading) {
    submitLabel = "Signing in…";
  } else if (mfaToken) {
    submitLabel = "Verify";
  } else {
    submitLabel = "Sign in";
  }

  if (checkingSetup) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4 text-sm text-muted-foreground">
        Checking instance status…
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4">
      {/* Brand header */}
      <div className="flex flex-col items-center mb-8">
        <div className="mb-4 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Server className="size-5" />
        </div>
        <div className="text-lg font-semibold text-foreground">System Control</div>
        <div className="text-xs text-muted-foreground mt-0.5">Infrastructure operations console</div>
      </div>

      {/* Card */}
      <div className="w-full max-w-md">
        <div className="rounded-xl border border-border bg-surface p-8">
          {/* Card header */}
          <div className="mb-6">
            <h1 className="mb-2 text-base font-semibold text-foreground">
              {mfaToken ? "Two-factor verification" : "Sign in to your console"}
            </h1>
            <p className="text-xs text-muted-foreground">
              {mfaToken
                ? "Enter the 6-digit code from your authenticator app"
                : "Operator credentials only"}
            </p>
          </div>

          {/* Error alert */}
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg bg-destructive/10 px-3 py-2.5 text-destructive">
              <AlertCircle className="mt-px size-4 shrink-0" />
              <span className="text-xs leading-normal">{error}</span>
            </div>
          )}

          <form onSubmit={onSubmit} className="space-y-4">
            {!mfaToken && (
              <>
                {/* Username */}
                <div>
                  <label htmlFor="login-username" className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    Username
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      id="login-username"
                      className="h-11 w-full rounded-lg border border-border bg-surface pl-9 pr-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      required
                    />
                  </div>
                </div>

                {/* Password */}
                <div>
                  <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      className="h-11 w-full rounded-lg border border-border bg-surface pl-9 pr-10 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(p => !p)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted-foreground hover:text-foreground"
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>

                {/* Remember me */}
                <div>
                  <label htmlFor="login-remember" aria-label="Remember me for 14 days" className="flex cursor-pointer select-none items-center gap-2">
                    <input
                      id="login-remember"
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="size-4 shrink-0 cursor-pointer accent-primary"
                    />
                    <div>
                      <span className="text-xs font-medium text-foreground">Remember me for 14 days</span>
                      <div className="mt-px text-xs text-muted-foreground">Only use this on trusted devices</div>
                    </div>
                  </label>
                </div>
              </>
            )}

            {/* MFA field */}
            {mfaToken && (
              <div>
                <label htmlFor="login-mfa-code" className="mb-1.5 block text-xs font-medium text-muted-foreground">
                  Authenticator code
                </label>
                <input
                  id="login-mfa-code"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  className="h-12 w-full rounded-lg border border-border bg-surface px-4 text-center font-mono text-xl font-semibold tracking-[0.5em] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  required
                  autoFocus
                />
              </div>
            )}

            {/* Submit button */}
            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading && (
                <svg className="size-4 animate-spin" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
                  <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
              )}
              {submitLabel}
            </button>

            {mfaToken && (
              <button
                type="button"
                onClick={() => { setMfaToken(null); setCode(""); setError(null); }}
                className="w-full rounded-lg p-2 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                ← Back to password
              </button>
            )}
          </form>
        </div>
      </div>

      <Toaster position="top-right" richColors />
    </div>
  );
}
