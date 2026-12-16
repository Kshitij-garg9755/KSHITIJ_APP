import { useState } from "react";
import { Activity, BarChart3, CheckCircle2, Clock3, Flag, ShieldCheck, Users } from "lucide-react";

export function AdminPage() {
  const [tab, setTab] = useState("Overview");
  const [notice, setNotice] = useState("");
  const stats = [
    { label: "Active users", value: "248K", change: "+12.4%", icon: Users },
    { label: "Posts today", value: "18.4K", change: "+8.1%", icon: Activity },
    { label: "Reels watched", value: "1.2M", change: "+18.7%", icon: BarChart3 },
    { label: "Open reports", value: "34", change: "-4.2%", icon: Flag },
  ];

  return (
    <div className="mx-auto max-w-[1180px] px-4 pb-24 pt-5 md:px-7 md:py-7">
      <header className="mb-6 flex items-center"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Mock console</p><h1 className="mt-1 text-2xl font-extrabold">Admin dashboard</h1></div><span className="ml-auto rounded-full bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-500">Demo data</span></header>
      {notice && <div className="mb-4 rounded-2xl bg-primary/10 px-4 py-3 text-sm font-bold text-primary">{notice}</div>}
      <div className="no-scrollbar mb-6 flex gap-2 overflow-x-auto">
        {["Overview", "Users", "Reports", "Verification", "Activity"].map((item) => <button key={item} onClick={() => setTab(item)} className={`h-9 shrink-0 rounded-full px-4 text-sm font-bold ${tab === item ? "bg-primary text-white" : "border border-line/[0.10] text-muted"}`}>{item}</button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(({ label, value, change, icon: Icon }) => <article key={label} className="rounded-[20px] border border-line/[0.08] bg-surface p-5"><div className="flex items-center"><span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary"><Icon size={18} /></span><span className="ml-auto text-xs font-bold text-emerald-500">{change}</span></div><p className="mt-5 text-2xl font-extrabold">{value}</p><p className="mt-1 text-xs text-muted">{label}</p></article>)}
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="rounded-[20px] border border-line/[0.08] bg-surface p-5">
          <div className="mb-5 flex items-center"><h2 className="text-sm font-bold">{tab === "Overview" ? "Platform activity" : `${tab} queue`}</h2><span className="ml-auto text-xs text-muted">{tab === "Overview" ? "Last 7 days" : "Local demo"}</span></div>
          {tab !== "Overview" ? (
            <div className="space-y-3">{["Aarav Mehta", "Mira Kapoor", "Theo Silva"].map((name) => <div key={name} className="flex h-14 items-center rounded-xl bg-elevated px-3"><span className="text-sm font-bold">{name}</span><button onClick={() => { setNotice(`${name}: ${tab === "Reports" ? "report resolved locally" : "demo action completed"}`); setTimeout(() => setNotice(""), 2200); }} className="ml-auto rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-white">{tab === "Reports" ? "Resolve" : "Review"}</button></div>)}</div>
          ) : (
          <div className="flex h-[220px] items-end gap-3 border-b border-line/[0.08] px-2">
            {[42, 58, 51, 72, 64, 88, 76].map((height, index) => <div key={index} className="flex h-full flex-1 items-end"><div style={{ height: `${height}%` }} className="w-full rounded-t-lg bg-gradient-to-t from-primary/40 to-primary" /></div>)}
          </div>
          )}
        </section>
        <section className="rounded-[20px] border border-line/[0.08] bg-surface p-5">
          <h2 className="mb-4 text-sm font-bold">Recent actions</h2>
          {[["Post removed", "2 minutes ago", CheckCircle2], ["User verified", "18 minutes ago", ShieldCheck], ["Report reviewed", "42 minutes ago", Clock3]].map(([label, time, Icon]) => (
            <div key={label as string} className="flex items-center py-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-elevated"><Icon size={16} /></span><div className="ml-3"><p className="text-sm font-bold">{label as string}</p><p className="text-xs text-muted">{time as string}</p></div></div>
          ))}
        </section>
      </div>
    </div>
  );
}
