import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import { useThemeStore, type ThemeMode } from "@/stores/themeStore";
import {
  Accessibility,
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  Languages,
  LockKeyhole,
  LogOut,
  Palette,
  PauseCircle,
  Shield,
  Trash2,
  UserRound,
} from "lucide-react";
import { authApi } from "@/auth/api";

const sections = [
  { icon: UserRound, label: "Account", detail: "Profile and personal information" },
  { icon: LockKeyhole, label: "Privacy", detail: "Profile visibility preferences" },
  { icon: Bell, label: "Notifications", detail: "In-app notification preferences" },
  { icon: Shield, label: "Security", detail: "Password and login activity" },
  { icon: Accessibility, label: "Accessibility", detail: "Motion and text preferences" },
];

const themeOptions: { mode: ThemeMode; detail: string }[] = [
  { mode: "light", detail: "Bright and clear" },
  { mode: "dark", detail: "Easy on the eyes" },
  { mode: "system", detail: "Match your device" },
];

function PreferenceSwitch({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative h-7 w-12 shrink-0 rounded-full p-1 transition-colors focus-ring ${checked ? "bg-primary" : "bg-elevated"}`}
    >
      <span className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-5" : ""}`} />
    </button>
  );
}

export function SettingsPage() {
  const navigate = useNavigate();
  const { logout, user, completeAccountAction } = useAuth();
  const { mode, setMode } = useThemeStore();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [language, setLanguage] = useState(() => localStorage.getItem("kshitij-language") === "Hindi" ? "Hindi" : "English");
  const [selectedSection, setSelectedSection] = useState<string | null>(null);
  const [privacyPrivate, setPrivacyPrivate] = useState(() => localStorage.getItem("kshitij-settings-private-profile") === "true");
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => localStorage.getItem("kshitij-settings-notifications") !== "false");
  const [accountAction, setAccountAction] = useState<"deactivate" | "delete" | null>(null);
  const [accountPassword, setAccountPassword] = useState("");
  const [accountActionError, setAccountActionError] = useState("");
  const [accountActionPending, setAccountActionPending] = useState(false);

  const updatePrivacy = () => {
    const next = !privacyPrivate;
    localStorage.setItem("kshitij-settings-private-profile", String(next));
    setPrivacyPrivate(next);
  };

  const updateNotifications = () => {
    const next = !notificationsEnabled;
    localStorage.setItem("kshitij-settings-notifications", String(next));
    setNotificationsEnabled(next);
  };

  const updateLanguage = () => {
    const next = language === "English" ? "Hindi" : "English";
    localStorage.setItem("kshitij-language", next);
    setLanguage(next);
  };

  const handleLogout = async () => {
    setLogoutError("");
    setLoggingOut(true);
    try {
      await logout();
      navigate("/welcome", { replace: true });
    } catch {
      setLogoutError("Could not sign out. Please try again.");
      setLoggingOut(false);
    }
  };

  const handleAccountAction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!accountAction) return;
    setAccountActionError("");
    setAccountActionPending(true);
    try {
      if (accountAction === "delete") {
        await authApi.requestAccountDeletion(accountPassword);
      } else {
        await authApi.deactivateAccount(accountPassword);
      }
      completeAccountAction();
      navigate("/welcome", { replace: true });
    } catch (requestError) {
      setAccountActionError(
        requestError instanceof Error ? requestError.message : "Could not update your account. Please try again.",
      );
      setAccountActionPending(false);
    }
  };

  return (
    <div className="mx-auto max-w-[760px] px-4 pb-28 pt-5 md:py-8">
      <header className="mb-6 flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line/[0.08] bg-surface text-muted transition hover:text-ink md:hidden"
          aria-label="Back"
        >
          <ArrowLeft size={19} />
        </button>
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-primary">Personal space</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight">Settings</h1>
        </div>
      </header>

      <section className="relative mb-6 overflow-hidden rounded-[24px] border border-primary/15 bg-gradient-to-br from-primary/20 via-surface to-secondary/10 p-5 sm:p-6">
        <div className="relative z-10">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-secondary">Make it yours</p>
          <h2 className="mt-2 text-xl font-extrabold">Your space, your way.</h2>
          <p className="mt-1 max-w-md text-sm leading-6 text-muted">
            Manage your account preferences and how KSHITIJ looks on this device.
          </p>
        </div>
        <div className="pointer-events-none absolute -right-7 -top-10 h-40 w-40 rounded-full bg-primary/10 blur-2xl" />
      </section>

      <section className="overflow-hidden rounded-[22px] border border-line/[0.08] bg-surface p-2 shadow-[var(--surface-shadow)]">
        <p className="px-3 pb-2 pt-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-muted">Account & preferences</p>
        {sections.map(({ icon: Icon, label, detail }) => (
          <button
            type="button"
            onClick={() => setSelectedSection(selectedSection === label ? null : label)}
            key={label}
            aria-expanded={selectedSection === label}
            className="group flex min-h-[72px] w-full items-center gap-3 rounded-[16px] px-3 text-left transition hover:bg-elevated/70 focus-ring"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-primary/10 text-secondary transition group-hover:bg-primary/15">
              <Icon size={18} />
            </span>
            <span className="min-w-0">
              <b className="block text-sm font-bold">{label}</b>
              <span className="mt-0.5 block text-xs text-muted">{detail}</span>
            </span>
            <ChevronRight className={`ml-auto shrink-0 text-muted transition-transform ${selectedSection === label ? "rotate-90" : ""}`} size={18} />
          </button>
        ))}
      </section>

      {selectedSection && (
        <section className="mt-4 rounded-[22px] border border-primary/15 bg-surface p-4 sm:p-5" aria-live="polite">
          <div className="mb-4 flex items-center">
            <h2 className="text-sm font-extrabold">{selectedSection}</h2>
            <button type="button" onClick={() => setSelectedSection(null)} className="ml-auto rounded-lg px-2 py-1 text-xs font-bold text-primary hover:bg-primary/10">
              Done
            </button>
          </div>
          {selectedSection === "Account" ? (
            <>
            <div className="flex items-center gap-3 rounded-2xl bg-elevated/60 p-3">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-primary/15 text-sm font-extrabold text-secondary">
                {user?.full_name.trim().charAt(0).toUpperCase() || "U"}
              </span>
              <span className="min-w-0">
                <b className="block truncate text-sm">{user?.full_name || "Your account"}</b>
                <span className="text-xs text-muted">@{user?.username || "user"}</span>
              </span>
              <Link to="/profile" className="ml-auto rounded-xl bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/15">
                View profile
              </Link>
            </div>
            <div className="mt-5 border-t border-line/[0.08] pt-4">
              <h3 className="text-sm font-extrabold">Account status</h3>
              <p className="mt-1 text-xs leading-5 text-muted">
                Deactivate to hide your account until you log in again, or request deletion to hide it immediately and permanently delete it after 30 days.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    setAccountAction("deactivate");
                    setAccountActionError("");
                  }}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line/[0.12] px-3 text-xs font-bold text-ink transition hover:bg-elevated"
                >
                  <PauseCircle size={16} /> Deactivate account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountAction("delete");
                    setAccountActionError("");
                  }}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-red-400/25 px-3 text-xs font-bold text-red-400 transition hover:bg-red-400/10"
                >
                  <Trash2 size={16} /> Request account deletion
                </button>
              </div>
              {accountAction && (
                <form onSubmit={handleAccountAction} className="mt-4 rounded-2xl bg-elevated/60 p-4">
                  <p className="text-sm font-bold">
                    {accountAction === "delete" ? "Request permanent deletion?" : "Deactivate your account?"}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted">
                    {accountAction === "delete"
                      ? "Your account and content will be hidden now. Log in within 30 days to cancel deletion; after that, your account and content are permanently removed."
                      : "Your profile and content will be hidden until you log in again."}
                  </p>
                  <label htmlFor="account-action-password" className="mt-3 block text-xs font-bold">
                    Confirm with your password
                  </label>
                  <input
                    id="account-action-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={accountPassword}
                    onChange={(event) => setAccountPassword(event.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-line/[0.12] bg-surface px-3 text-sm text-ink outline-none focus:border-primary"
                  />
                  {accountActionError && <p role="alert" className="mt-2 text-xs text-red-400">{accountActionError}</p>}
                  <div className="mt-3 flex gap-2">
                    <button
                      type="submit"
                      disabled={accountActionPending || !accountPassword}
                      className={`min-h-10 rounded-xl px-4 text-xs font-bold text-white disabled:opacity-60 ${
                        accountAction === "delete" ? "bg-red-500" : "bg-primary"
                      }`}
                    >
                      {accountActionPending
                        ? "Please wait..."
                        : accountAction === "delete"
                          ? "Confirm deletion request"
                          : "Confirm deactivation"}
                    </button>
                    <button
                      type="button"
                      disabled={accountActionPending}
                      onClick={() => {
                        setAccountAction(null);
                        setAccountPassword("");
                        setAccountActionError("");
                      }}
                      className="min-h-10 rounded-xl px-4 text-xs font-bold text-muted hover:bg-surface"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
            </>
          ) : selectedSection === "Privacy" ? (
            <>
              <div className="flex items-center gap-4">
                <span className="min-w-0">
                  <b className="block text-sm">Private profile</b>
                  <span className="mt-1 block text-xs leading-5 text-muted">Saved on this device only; profile visibility is not affected yet.</span>
                </span>
                <PreferenceSwitch checked={privacyPrivate} label="Private profile preference" onChange={updatePrivacy} />
              </div>
            </>
          ) : selectedSection === "Notifications" ? (
            <div className="flex items-center gap-4">
              <span className="min-w-0">
                <b className="block text-sm">In-app notifications</b>
                <span className="mt-1 block text-xs leading-5 text-muted">Saved on this device only; notification delivery is unchanged.</span>
              </span>
              <PreferenceSwitch checked={notificationsEnabled} label="In-app notifications preference" onChange={updateNotifications} />
            </div>
          ) : (
            <p className="rounded-2xl bg-elevated/60 p-3 text-sm leading-6 text-muted">
              These {selectedSection.toLowerCase()} options are not available in this demo yet.
            </p>
          )}
        </section>
      )}

      <section className="mt-5 rounded-[22px] border border-line/[0.08] bg-surface p-4 shadow-[var(--surface-shadow)] sm:p-5">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-[14px] bg-primary/10 text-secondary"><Palette size={18} /></span>
          <span>
            <h2 className="text-sm font-extrabold">Appearance</h2>
            <p className="mt-0.5 text-xs text-muted">Choose the look that feels right</p>
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {themeOptions.map(({ mode: themeMode, detail }) => (
            <button
              type="button"
              key={themeMode}
              onClick={() => setMode(themeMode)}
              aria-pressed={mode === themeMode}
              className={`relative min-h-[72px] rounded-[16px] border px-2 py-3 text-left transition focus-ring ${
                mode === themeMode ? "border-primary/50 bg-primary/10 text-primary" : "border-line/[0.08] bg-canvas/40 text-muted hover:bg-elevated/70"
              }`}
            >
              <span className="flex items-center justify-between">
                <b className="text-xs capitalize">{themeMode}</b>
                {mode === themeMode && <Check size={14} />}
              </span>
              <span className="mt-2 block text-[10px] leading-4 text-muted">{detail}</span>
            </button>
          ))}
        </div>
      </section>

      <button
        type="button"
        onClick={updateLanguage}
        className="mt-4 flex min-h-[70px] w-full items-center gap-3 rounded-[20px] border border-line/[0.08] bg-surface px-4 text-left transition hover:bg-elevated/60 focus-ring"
      >
        <span className="grid h-10 w-10 place-items-center rounded-[14px] bg-primary/10 text-secondary"><Languages size={18} /></span>
        <span className="min-w-0">
          <b className="block text-sm">Language</b>
          <span className="mt-0.5 block break-words text-xs leading-4 text-muted">{language} · saved locally; UI stays English</span>
        </span>
        <ChevronRight className="ml-auto text-muted" size={18} />
      </button>

      <div className="mt-5">
        {logoutError && <p role="alert" className="mb-3 rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-400">{logoutError}</p>}
        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="flex h-12 w-full items-center justify-center rounded-[16px] border border-red-400/20 bg-red-400/[0.04] text-sm font-bold text-red-400 transition hover:bg-red-400/10 disabled:opacity-60"
        >
          <LogOut size={17} className="mr-2" />
          {loggingOut ? "Signing out..." : "Sign out"}
        </button>
      </div>
    </div>
  );
}
