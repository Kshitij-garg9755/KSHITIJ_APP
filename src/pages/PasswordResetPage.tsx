import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, KeyRound, LockKeyhole } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { authApi } from "@/auth/api";

export function PasswordResetPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const [email, setEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [requestSubmitted, setRequestSubmitted] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function requestReset(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await authApi.requestPasswordReset(email.trim());
      setRequestSubmitted(true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not request a password reset.");
    } finally {
      setBusy(false);
    }
  }

  async function saveNewPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await authApi.resetPassword(token, newPassword);
      setPasswordChanged(true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not reset your password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 sm:px-6">
      <header className="mx-auto max-w-5xl">
        <Logo />
      </header>
      <section className="mx-auto mt-10 max-w-md rounded-[28px] border border-line/[0.08] bg-surface p-6 shadow-[var(--surface-shadow)] sm:mt-16 sm:p-8">
        {passwordChanged ? (
          <div className="text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-500"><KeyRound size={21} /></span>
            <h1 className="mt-5 text-2xl font-extrabold">Password changed</h1>
            <p className="mt-2 text-sm leading-6 text-muted">You can now sign in with your new password. For your security, other active sessions have been signed out.</p>
            <Link to="/welcome" className="mt-6 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white">Back to login</Link>
          </div>
        ) : token ? (
          <>
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><LockKeyhole size={21} /></span>
            <h1 className="mt-5 text-2xl font-extrabold">Choose a new password</h1>
            <p className="mt-2 text-sm leading-6 text-muted">Your reset link works once and expires after 30 minutes.</p>
            <form onSubmit={(event) => void saveNewPassword(event)} className="mt-6 space-y-4">
              <label htmlFor="reset-new-password" className="block text-xs font-bold">
                New password
                <input
                  id="reset-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="At least 12 characters"
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/[0.12] bg-canvas px-3 text-sm outline-none focus:border-primary"
                />
              </label>
              <label htmlFor="reset-confirm-password" className="block text-xs font-bold">
                Confirm new password
                <input
                  id="reset-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/[0.12] bg-canvas px-3 text-sm outline-none focus:border-primary"
                />
              </label>
              {error && <p role="alert" className="rounded-xl border border-red-500/15 bg-red-500/[0.08] px-3 py-2 text-xs leading-5 text-red-500">{error}</p>}
              <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-60">
                {busy ? "Please wait…" : "Update password"}
              </button>
            </form>
            <p className="mt-5 text-center text-xs text-muted">
              Link not working? <Link to="/password-reset" className="font-bold text-primary hover:text-secondary">Request a new one</Link>
            </p>
          </>
        ) : requestSubmitted ? (
          <div className="text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><KeyRound size={21} /></span>
            <h1 className="mt-5 text-2xl font-extrabold">Check your Gmail</h1>
            <p className="mt-2 text-sm leading-6 text-muted">If an account matches that Gmail address, we’ll try to send a reset link. Check spam too; if no email arrives, try again or contact the app owner.</p>
            <button type="button" onClick={() => setRequestSubmitted(false)} className="mt-6 min-h-11 w-full rounded-xl border border-line/[0.12] px-4 text-sm font-bold text-ink hover:bg-elevated">Try another email</button>
          </div>
        ) : (
          <>
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><LockKeyhole size={21} /></span>
            <h1 className="mt-5 text-2xl font-extrabold">Forgot your password?</h1>
            <p className="mt-2 text-sm leading-6 text-muted">Enter the Gmail address on your account. We’ll send a one-time reset link if it matches an account.</p>
            <form onSubmit={(event) => void requestReset(event)} className="mt-6 space-y-4">
              <label htmlFor="reset-email" className="block text-xs font-bold">
                Gmail address
                <input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@gmail.com"
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/[0.12] bg-canvas px-3 text-sm outline-none focus:border-primary"
                />
              </label>
              {error && <p role="alert" className="rounded-xl border border-red-500/15 bg-red-500/[0.08] px-3 py-2 text-xs leading-5 text-red-500">{error}</p>}
              <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-60">
                {busy ? "Please wait…" : "Send reset link"}
              </button>
            </form>
          </>
        )}
        {!passwordChanged && (
          <Link to="/welcome" className="mt-5 inline-flex items-center gap-2 text-xs font-bold text-muted transition hover:text-primary">
            <ArrowLeft size={14} /> Back to login
          </Link>
        )}
      </section>
    </main>
  );
}
