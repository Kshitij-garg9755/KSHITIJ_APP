import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { authApi } from "@/auth/api";
import { useAuth } from "@/auth/useAuth";
import { Logo } from "@/components/ui/Logo";

export function AuthPage() {
  const navigate = useNavigate();
  const { setAuthenticatedUser } = useAuth();
  const [screen, setScreen] = useState<"welcome" | "account" | "interests">("welcome");
  const [flow, setFlow] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [assignedUsername, setAssignedUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedInterests, setSelectedInterests] = useState(["Design", "Photography", "Music"]);

  const authenticate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (flow === "register") {
        const result = await authApi.register(fullName, email, password);
        setAuthenticatedUser(result.user);
        setAssignedUsername(result.username);
      } else {
        const result = await authApi.login(username, password);
        setAuthenticatedUser(result.user);
        setAssignedUsername(result.user.username);
      }
      setScreen("interests");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not authenticate.");
    } finally {
      setBusy(false);
    }
  };

  const openAccount = (nextFlow: "login" | "register") => {
    setFlow(nextFlow);
    setError("");
    setPassword("");
    setScreen("account");
  };

  return (
    <main className="grid min-h-screen bg-canvas md:grid-cols-[1fr_480px]">
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-[#7657F5] via-[#513b9d] to-[#171526] p-12 md:flex md:flex-col">
        <Logo />
        <div className="m-auto max-w-[480px]"><p className="text-sm font-bold uppercase tracking-[0.18em] text-white/60">Create your circle</p><h1 className="mt-5 text-5xl font-extrabold leading-[1.08] text-white">Your world.<br />Your people.</h1><p className="mt-5 max-w-sm text-base leading-7 text-white/70">Share moments, discover ideas, and stay close to the people who make life interesting.</p></div>
        <p className="text-xs text-white/50">Username and password · Self-hosted authentication</p>
      </section>
      <section className="flex min-h-screen flex-col px-6 py-6 md:px-12">
        <div className="flex md:justify-end"><Logo className="md:hidden" /></div>
        {screen === "welcome" && <AuthShell title="Welcome to KSHITIJ" subtitle="Create an account or log in with your username and password."><button onClick={() => openAccount("register")} className="h-12 w-full rounded-[14px] bg-primary text-sm font-bold text-white">Create account</button><button onClick={() => openAccount("login")} className="mt-3 h-12 w-full rounded-[14px] border border-line/[0.10] text-sm font-bold">Log in</button><p className="mt-5 text-center text-xs text-muted">Your password is securely hashed before storage.</p></AuthShell>}
        {screen === "account" && <AuthShell title={flow === "login" ? "Welcome back" : "Create your account"} subtitle={flow === "login" ? "Enter your username and password." : "Use your name, Gmail address, and a password of at least 12 characters."}>
          <form onSubmit={authenticate}>
            {flow === "register" ? <>
              <Field label="Full name" placeholder="Aarav Mehta" value={fullName} onChange={setFullName} required autoComplete="name" />
              <Field label="Gmail" placeholder="you@gmail.com" type="email" value={email} onChange={setEmail} required autoComplete="email" />
            </> : <Field label="Username" placeholder="your.username" value={username} onChange={(value) => setUsername(value.toLowerCase())} required autoComplete="username" />}
            <Field label="Password" placeholder={flow === "register" ? "At least 12 characters" : "Your password"} type="password" value={password} onChange={setPassword} required minLength={flow === "register" ? 12 : 1} maxLength={128} autoComplete={flow === "register" ? "new-password" : "current-password"} />
            {error && <p role="alert" className="mb-4 rounded-xl bg-red-500/10 p-3 text-xs leading-5 text-red-500">{error}</p>}
            <button disabled={busy} className="flex h-12 w-full items-center justify-center rounded-[14px] bg-primary text-sm font-bold text-white disabled:opacity-60">
              {busy ? "Please wait..." : flow === "register" ? "Create account" : "Log in"}
              <ArrowRight className="ml-2" size={17} />
            </button>
          </form>
          <button onClick={() => { setError(""); setScreen("welcome"); }} className="mt-4 flex h-10 w-full items-center justify-center text-xs font-bold text-muted"><ArrowLeft size={15} className="mr-1" /> Back</button>
        </AuthShell>}
        {screen === "interests" && <AuthShell title="What interests you?" subtitle="Choose at least three to personalize your feed.">{flow === "register" && <p className="mb-5 rounded-xl bg-primary/10 p-4 text-center text-sm font-bold text-primary">Your username: @{assignedUsername}</p>}<span className="mb-5 grid h-16 w-16 place-items-center rounded-full bg-primary/10 text-primary"><Check size={28} /></span><div className="flex flex-wrap gap-2">{["Design", "Photography", "Music", "Travel", "Technology", "Fashion", "Food", "Fitness"].map((item) => <button key={item} onClick={() => setSelectedInterests((items) => items.includes(item) ? items.filter((value) => value !== item) : [...items, item])} className={`h-10 rounded-full px-4 text-sm font-bold ${selectedInterests.includes(item) ? "bg-primary text-white" : "border border-line/[0.10] text-muted"}`}>{item}</button>)}</div><p className="mt-4 text-xs text-muted">{selectedInterests.length} selected</p><button disabled={selectedInterests.length < 3} onClick={() => navigate("/")} className={`mt-6 flex h-12 w-full items-center justify-center rounded-[14px] text-sm font-bold text-white ${selectedInterests.length >= 3 ? "bg-primary" : "bg-elevated text-muted"}`}>Open KSHITIJ</button></AuthShell>}
      </section>
    </main>
  );
}

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <div className="m-auto w-full max-w-[380px] py-10"><h1 className="text-3xl font-extrabold">{title}</h1><p className="mb-7 mt-2 text-sm leading-6 text-muted">{subtitle}</p>{children}</div>;
}

function Field({ label, placeholder, type = "text", value, onChange, required, autoComplete, minLength, maxLength }: { label: string; placeholder: string; type?: string; value?: string; onChange?: (value: string) => void; required?: boolean; autoComplete?: string; minLength?: number; maxLength?: number }) {
  return <label className="mb-4 block"><span className="mb-2 block text-xs font-bold">{label}</span><input type={type} value={value} onChange={(event) => onChange?.(event.target.value)} className="h-12 w-full rounded-[14px] border border-line/[0.10] bg-surface px-4 text-sm outline-none focus:border-primary" placeholder={placeholder} required={required} minLength={minLength} maxLength={maxLength} autoComplete={autoComplete} /></label>;
}
