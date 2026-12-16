import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ArrowRight,
  AtSign,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Sparkles,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { authApi } from "@/auth/api";
import { useAuth } from "@/auth/useAuth";
import { Logo } from "@/components/ui/Logo";

export function AuthPage() {
  const navigate = useNavigate();
  const { setAuthenticatedUser } = useAuth();
  const [screen, setScreen] = useState<"account" | "created">("account");
  const [flow, setFlow] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [assignedUsername, setAssignedUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const authenticate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (flow === "register") {
        const result = await authApi.register(fullName, email, password);
        setAuthenticatedUser(result.user);
        setAssignedUsername(result.username);
        setScreen("created");
      } else {
        const result = await authApi.login(username, password);
        setAuthenticatedUser(result.user);
        navigate("/", { replace: true });
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not authenticate.");
    } finally {
      setBusy(false);
    }
  };

  const switchFlow = (nextFlow: "login" | "register") => {
    setFlow(nextFlow);
    setError("");
    setPassword("");
    setShowPassword(false);
  };

  return (
    <main className="relative min-h-screen overflow-hidden bg-canvas md:grid md:grid-cols-[minmax(0,1.05fr)_minmax(420px,0.95fr)]">
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-primary/15 blur-3xl md:hidden" />
      <div className="pointer-events-none absolute -bottom-28 -right-20 h-80 w-80 rounded-full bg-secondary/10 blur-3xl md:hidden" />

      <section className="relative hidden min-h-screen overflow-hidden bg-[#12111c] px-10 py-9 text-white md:flex md:flex-col md:px-12 lg:px-16">
        <div className="pointer-events-none absolute -right-36 top-12 h-[28rem] w-[28rem] rounded-full bg-primary/25 blur-[100px]" />
        <div className="pointer-events-none absolute -bottom-48 -left-40 h-[34rem] w-[34rem] rounded-full bg-secondary/15 blur-[110px]" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_22%_20%,rgba(255,255,255,0.08),transparent_35%)]" />

        <Logo className="relative z-10 text-white" />
        <div className="relative z-10 m-auto w-full max-w-[560px] py-12">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-2 text-[10px] font-extrabold uppercase tracking-[0.18em] text-white/75">
            <Sparkles size={14} className="text-secondary" />
            A little more connected
          </div>
          <h1 className="mt-7 max-w-[540px] text-5xl font-extrabold leading-[1.08] tracking-[-0.045em] lg:text-6xl">
            Find your people.
            <span className="mt-1 block bg-gradient-to-r from-[#c7baff] via-[#a18aff] to-[#f0b7ff] bg-clip-text text-transparent">
              Share your world.
            </span>
          </h1>
          <p className="mt-6 max-w-md text-base leading-7 text-white/65">
            Keep up with the moments, ideas, and conversations that make your
            corner of the world feel like yours.
          </p>

          <div className="relative mt-12 max-w-[420px] rounded-[26px] border border-white/10 bg-white/[0.07] p-5 shadow-[0_24px_70px_rgba(0,0,0,0.28)] backdrop-blur-xl">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-primary to-secondary text-white">
                <KeyRound size={19} />
              </span>
              <span>
                <b className="block text-sm">Your space, your people</b>
                <span className="mt-1 block text-xs text-white/50">A community that feels close.</span>
              </span>
              <span className="ml-auto h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.65)]" />
            </div>
            <div className="mt-5 h-px bg-white/10" />
            <p className="mt-4 text-sm leading-6 text-white/75">
              “The best moments are the ones we get to share.”
            </p>
            <div className="mt-4 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.15em] text-white/40">
              <span className="h-1.5 w-1.5 rounded-full bg-secondary" />
              Made for meaningful connections
            </div>
          </div>
        </div>
        <p className="relative z-10 text-xs text-white/40">
          KSHITIJ <span className="mx-2 text-white/20">·</span> A space to stay connected
        </p>
      </section>

      <section className="relative z-10 flex min-h-screen flex-col px-5 py-5 sm:px-8 sm:py-7 md:px-10 lg:px-14">
        <div className="md:hidden">
          <Logo />
        </div>
        <AuthShell
          title={screen === "created" ? "You’re all set" : flow === "login" ? "Welcome back" : "Create your account"}
          subtitle={
            screen === "created"
              ? "Your account is ready. Save this username for your next login."
              : flow === "login"
                ? "Log in to catch up with your people."
                : "Join in with your name, Gmail address, and a password."
          }
        >
          {screen === "created" ? (
            <>
              <div className="mb-5 rounded-2xl border border-primary/15 bg-primary/[0.08] p-4 text-center">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-muted">Your username</span>
                <p className="mt-1 text-lg font-extrabold text-primary">@{assignedUsername}</p>
              </div>
              <button
                type="button"
                onClick={() => navigate("/", { replace: true })}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-primary to-secondary text-sm font-extrabold text-white shadow-[0_10px_28px_rgba(118,87,245,0.25)] transition hover:brightness-110 focus-ring"
              >
                Open KSHITIJ <ArrowRight size={17} />
              </button>
            </>
          ) : (
            <>
              <form onSubmit={authenticate} className="space-y-1">
                {flow === "register" ? (
                  <>
                    <Field
                      id="auth-full-name"
                      label="Full name"
                      placeholder="Aarav Mehta"
                      value={fullName}
                      onChange={setFullName}
                      required
                      autoComplete="name"
                    />
                    <Field
                      id="auth-email"
                      label="Gmail address"
                      placeholder="you@gmail.com"
                      type="email"
                      value={email}
                      onChange={setEmail}
                      required
                      autoComplete="email"
                      leading={<AtSign size={17} />}
                    />
                  </>
                ) : (
                  <Field
                    id="auth-username"
                    label="Username"
                    placeholder="your.username"
                    value={username}
                    onChange={(value) => setUsername(value.toLowerCase())}
                    required
                    autoComplete="username"
                    leading={<AtSign size={17} />}
                  />
                )}
                <Field
                  id="auth-password"
                  label="Password"
                  placeholder={flow === "register" ? "At least 12 characters" : "Enter your password"}
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={setPassword}
                  required
                  minLength={flow === "register" ? 12 : 1}
                  maxLength={128}
                  autoComplete={flow === "register" ? "new-password" : "current-password"}
                  leading={<LockKeyhole size={17} />}
                  trailing={
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="grid h-9 w-9 place-items-center rounded-xl text-muted transition hover:bg-elevated hover:text-ink focus-ring"
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  }
                />
                {error && (
                  <p role="alert" className="rounded-2xl border border-red-500/15 bg-red-500/[0.08] px-4 py-3 text-xs leading-5 text-red-500">
                    {error}
                  </p>
                )}
                <button
                  disabled={busy}
                  className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-primary to-secondary text-sm font-extrabold text-white shadow-[0_10px_28px_rgba(118,87,245,0.25)] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60 focus-ring"
                >
                  {busy ? "Please wait..." : flow === "register" ? "Create account" : "Log in"}
                  <ArrowRight size={17} />
                </button>
              </form>

              {flow === "login" && (
                <div className="-mt-1 mb-4 text-right">
                  <Link to="/password-reset" className="text-xs font-bold text-primary transition hover:text-secondary focus-ring">
                    Forgot password?
                  </Link>
                </div>
              )}
              <div className="my-5 flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.14em] text-muted/70">
                <span className="h-px flex-1 bg-line/[0.08]" />
                <span>Secure sign-in</span>
                <span className="h-px flex-1 bg-line/[0.08]" />
              </div>
              <p className="text-center text-[11px] leading-5 text-muted">
                <LockKeyhole size={13} className="mr-1 inline-block align-[-2px]" />
                Your password is protected and never shown on your profile.
              </p>
              <p className="mt-6 text-center text-sm text-muted">
                {flow === "login" ? "New to KSHITIJ?" : "Already have an account?"}{" "}
                <button
                  type="button"
                  onClick={() => switchFlow(flow === "login" ? "register" : "login")}
                  className="font-extrabold text-primary transition hover:text-secondary focus-ring"
                >
                  {flow === "login" ? "Create account" : "Log in"}
                </button>
              </p>
            </>
          )}
        </AuthShell>
        <p className="mt-3 text-center text-[10px] text-muted/60 md:mt-0">
          © KSHITIJ <span className="mx-1.5">·</span> Your community, your way
        </p>
      </section>
    </main>
  );
}

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="m-auto w-full max-w-[440px] py-8">
      <div className="rounded-[28px] border border-line/[0.08] bg-surface p-6 shadow-[var(--surface-shadow)] sm:p-8">
        <div className="mb-7">
          <span className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Sparkles size={21} />
          </span>
          <h1 className="text-[28px] font-extrabold tracking-[-0.035em] sm:text-[32px]">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-muted">{subtitle}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  placeholder,
  type = "text",
  value,
  onChange,
  required,
  autoComplete,
  minLength,
  maxLength,
  leading,
  trailing,
}: {
  id: string;
  label: string;
  placeholder: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  autoComplete?: string;
  minLength?: number;
  maxLength?: number;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <label htmlFor={id} className="mb-4 block">
      <span className="mb-2 block text-xs font-extrabold text-ink/80">{label}</span>
      <span className="relative block">
        {leading && (
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted">
            {leading}
          </span>
        )}
        <input
          id={id}
          type={type}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={`h-[52px] w-full rounded-2xl border border-line/[0.10] bg-canvas/60 text-sm text-ink outline-none transition placeholder:text-muted/55 focus:border-primary/60 focus:bg-surface focus:ring-4 focus:ring-primary/10 ${
            leading ? "pl-12" : "pl-4"
          } ${trailing ? "pr-12" : "pr-4"}`}
          placeholder={placeholder}
          required={required}
          minLength={minLength}
          maxLength={maxLength}
          autoComplete={autoComplete}
        />
        {trailing && <span className="absolute right-2 top-1/2 -translate-y-1/2">{trailing}</span>}
      </span>
    </label>
  );
}
