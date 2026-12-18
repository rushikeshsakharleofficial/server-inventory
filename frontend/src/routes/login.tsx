import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { api, API_BASE, userStore, type LoginResponse } from "@/lib/api";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { AlertCircle, Eye, EyeOff } from "lucide-react";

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
        // Remember-me cookie may still be valid (the "/" redirect runs on the server and cannot see it).
        const me = await fetch(`${API_BASE}/api/auth/me`, {
          credentials: "include",
          headers: { "X-Requested-With": "sic", Accept: "application/json" },
        });
        if (me.ok && active) {
          const u = await me.json();
          userStore.set({ username: u.username, full_name: u.full_name, role: u.role });
          navigate({ to: "/dashboard" });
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
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="w-full max-w-[360px]">
        {/* Brand */}
        <div className="mb-10 flex items-center gap-3 text-foreground">
          <svg viewBox="0 0 24 24" className="size-6" fill="none" aria-hidden="true">
            <rect x="3" y="4" width="18" height="4" rx="1.5" fill="currentColor" />
            <rect x="3" y="10" width="18" height="4" rx="1.5" fill="currentColor" />
            <rect x="3" y="16" width="18" height="4" rx="1.5" fill="currentColor" />
            <circle cx="17" cy="18" r="1" className="fill-success" />
          </svg>
          <span className="text-sm font-medium">System Control</span>
        </div>

        <div>
          <div className="mb-6">
            <h1 className="mb-1 text-xl font-medium text-foreground">
              {mfaToken ? "Two-factor verification" : "Sign in"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {mfaToken
                ? "Enter the 6-digit code from your authenticator app"
                : "Operator credentials only"}
            </p>
          </div>

          {/* Error alert */}
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-md bg-destructive/10 px-3 py-2 text-destructive">
              <AlertCircle className="mt-px size-4 shrink-0" />
              <span className="text-xs leading-normal">{error}</span>
            </div>
          )}

          <form onSubmit={onSubmit} className="space-y-4">
            {!mfaToken && (
              <>
                {/* Username */}
                <div>
                  <label htmlFor="login-username" className="mb-1.5 block text-xs text-muted-foreground">
                    Username
                  </label>
                  <div className="relative">
                    <input
                      id="login-username"
                      className="h-9 w-full rounded-md border border-border bg-transparent px-3 text-sm transition-colors hover:border-foreground/20 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      required
                    />
                  </div>
                </div>

                {/* Password */}
                <div>
                  <label htmlFor="login-password" className="mb-1.5 block text-xs text-muted-foreground">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      className="h-9 w-full rounded-md border border-border bg-transparent pl-3 pr-9 text-sm transition-colors hover:border-foreground/20 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(p => !p)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>

                {/* Remember me */}
                <div>
                  <label htmlFor="login-remember" aria-label="Remember me" className="flex cursor-pointer select-none items-center gap-2">
                    <input
                      id="login-remember"
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="size-4 shrink-0 cursor-pointer accent-primary"
                    />
                    <span className="text-xs text-muted-foreground">Keep me signed in on this device. Only use this on trusted devices.</span>
                  </label>
                </div>
              </>
            )}

            {/* MFA field */}
            {mfaToken && (
              <div>
                <label htmlFor="login-mfa-code" className="mb-1.5 block text-xs text-muted-foreground">
                  Authenticator code
                </label>
                <input
                  id="login-mfa-code"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  className="h-12 w-full rounded-md border border-border bg-transparent px-4 text-center font-mono text-xl font-medium tracking-[0.5em] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              className="mt-2 flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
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
                className="w-full rounded-md p-2 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
