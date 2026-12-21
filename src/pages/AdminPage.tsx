import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  BadgeCheck,
  Clapperboard,
  Flag,
  Heart,
  Mail,
  MessageCircle,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { socialApi, type AdminOverview, type AdminUser, type ContentReport } from "@/social/api";
import { formatRelativeTime } from "@/social/formatRelativeTime";

type AdminTab = "Overview" | "Users" | "Reports";

export function AdminPage() {
  const [tab, setTab] = useState<AdminTab>("Overview");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [reports, setReports] = useState<ContentReport[]>([]);
  const [reportFilter, setReportFilter] = useState<"open" | "resolved" | "dismissed" | "all">("open");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function showNotice(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice((current) => (current === message ? "" : current)), 2600);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    if (tab === "Overview") {
      socialApi.adminOverview()
        .then((data) => {
          if (active) setOverview(data);
        })
        .catch((requestError: unknown) => {
          if (active) setError(requestError instanceof Error ? requestError.message : "Could not load overview.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else if (tab === "Users") {
      socialApi.adminListUsers(userQuery.trim())
        .then(({ users: loaded }) => {
          if (active) setUsers(loaded);
        })
        .catch((requestError: unknown) => {
          if (active) setError(requestError instanceof Error ? requestError.message : "Could not load users.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      socialApi.adminListReports(reportFilter)
        .then(({ reports: loaded }) => {
          if (active) setReports(loaded);
        })
        .catch((requestError: unknown) => {
          if (active) setError(requestError instanceof Error ? requestError.message : "Could not load reports.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [tab, userQuery, reportFilter]);

  async function toggleVerify(person: AdminUser) {
    setError("");
    try {
      const result = await socialApi.adminVerifyUser(person.id, !person.is_verified);
      setUsers((current) =>
        current.map((item) => (item.id === person.id ? { ...item, is_verified: result.is_verified } : item)),
      );
      showNotice(`@${person.username} ${result.is_verified ? "verified" : "unverified"}.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update verification.");
    }
  }

  async function resolveReport(report: ContentReport, status: "resolved" | "dismissed", removeContent = false) {
    setError("");
    try {
      await socialApi.adminResolveReport(report.id, status, removeContent);
      setReports((current) => current.filter((item) => item.id !== report.id));
      showNotice(
        removeContent
          ? "Report resolved and content removed."
          : `Report marked as ${status}.`,
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update report.");
    }
  }

  const statCards = overview
    ? [
      { label: "Total users", value: overview.stats.total_users, icon: Users },
      { label: "Active (24h)", value: overview.stats.active_24h, icon: Activity },
      { label: "Posts", value: overview.stats.total_posts, icon: MessageCircle },
      { label: "Reels", value: overview.stats.total_reels, icon: Clapperboard },
      { label: "Likes", value: overview.stats.total_likes, icon: Heart },
      { label: "Comments", value: overview.stats.total_comments, icon: MessageCircle },
      { label: "Messages", value: overview.stats.total_messages, icon: Mail },
      { label: "Open reports", value: overview.stats.open_reports, icon: Flag },
    ]
    : [];

  const maxDayPosts = Math.max(1, ...(overview?.daily_activity.map((item) => item.posts + item.signups) ?? [1]));

  return (
    <div className="mx-auto max-w-[1180px] px-4 pb-24 pt-5 md:px-7 md:py-7">
      <header className="mb-6 flex items-center">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Live console</p>
          <h1 className="mt-1 text-2xl font-extrabold">Admin dashboard</h1>
        </div>
        <span className="ml-auto rounded-full bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-500">Live data</span>
      </header>

      {error && <p role="alert" className="mb-4 rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-500">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-2xl bg-primary/10 px-4 py-3 text-sm font-bold text-primary">{notice}</p>}

      <div className="no-scrollbar mb-6 flex gap-2 overflow-x-auto">
        {(["Overview", "Users", "Reports"] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={`h-9 shrink-0 rounded-full px-4 text-sm font-bold ${tab === item ? "bg-primary text-white" : "border border-line/[0.10] text-muted"}`}
          >
            {item}
          </button>
        ))}
      </div>

      {loading && <p className="py-12 text-center text-sm text-muted">Loading live {tab.toLowerCase()}…</p>}

      {!loading && tab === "Overview" && overview && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {statCards.map(({ label, value, icon: Icon }) => (
              <article key={label} className="rounded-[20px] border border-line/[0.08] bg-surface p-5">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
                  <Icon size={18} />
                </span>
                <p className="mt-4 text-2xl font-extrabold">{value}</p>
                <p className="mt-1 text-xs text-muted">{label}</p>
              </article>
            ))}
          </div>
          <section className="mt-5 rounded-[20px] border border-line/[0.08] bg-surface p-5">
            <div className="mb-5 flex items-center">
              <h2 className="text-sm font-bold">7-day posts & signups</h2>
              <span className="ml-auto text-xs text-muted">Real database timestamps</span>
            </div>
            <div className="flex h-[220px] items-end gap-3 border-b border-line/[0.08] px-2">
              {overview.daily_activity.map((day) => {
                const total = day.posts + day.signups;
                const heightPct = Math.max(4, Math.round((total / maxDayPosts) * 100));
                return (
                  <div key={day.day_offset} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                    <span className="text-[10px] font-bold text-muted">{total}</span>
                    <div
                      style={{ height: `${heightPct}%` }}
                      title={`${day.posts} posts, ${day.signups} signups`}
                      className="w-full rounded-t-lg bg-gradient-to-t from-primary/40 to-primary"
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex gap-3 px-2 text-center text-[10px] text-muted">
              {overview.daily_activity.map((day) => (
                <span key={day.day_offset} className="flex-1">
                  {day.day_offset === 0 ? "Today" : `${day.day_offset}d ago`}
                </span>
              ))}
            </div>
          </section>
        </>
      )}

      {!loading && tab === "Users" && (
        <section className="rounded-[20px] border border-line/[0.08] bg-surface p-5">
          <label className="mb-4 flex h-11 items-center rounded-xl border border-line/[0.10] bg-canvas px-3">
            <Search size={16} className="text-muted" />
            <input
              value={userQuery}
              onChange={(event) => setUserQuery(event.target.value)}
              placeholder="Search users by name, @username, or email"
              className="h-full flex-1 bg-transparent px-3 text-sm outline-none"
            />
          </label>
          <div className="space-y-2">
            {users.map((person) => (
              <div key={person.id} className="flex items-center gap-3 rounded-2xl bg-elevated p-3">
                <ProfileAvatar name={person.full_name} avatarUrl={person.avatar_url} size="sm" />
                <div className="min-w-0 flex-1">
                  <Link to={`/profile/${encodeURIComponent(person.username)}`} className="flex items-center gap-1 truncate text-sm font-bold hover:underline">
                    {person.full_name}
                    {person.is_verified && <BadgeCheck size={14} className="shrink-0 text-sky-500" />}
                  </Link>
                  <p className="truncate text-xs text-muted">
                    @{person.username} · {person.post_count} posts · {person.follower_count} followers
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleVerify(person)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold ${
                    person.is_verified ? "bg-sky-500/15 text-sky-500" : "bg-primary text-white"
                  }`}
                >
                  <BadgeCheck size={14} />
                  {person.is_verified ? "Verified" : "Verify"}
                </button>
              </div>
            ))}
            {users.length === 0 && <p className="py-8 text-center text-sm text-muted">No users found.</p>}
          </div>
        </section>
      )}

      {!loading && tab === "Reports" && (
        <section className="rounded-[20px] border border-line/[0.08] bg-surface p-5">
          <div className="mb-4 flex gap-2">
            {(["open", "resolved", "dismissed", "all"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setReportFilter(item)}
                className={`h-8 rounded-full px-3 text-xs font-bold capitalize ${reportFilter === item ? "bg-primary text-white" : "bg-elevated text-muted"}`}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="space-y-3">
            {reports.map((report) => (
              <article key={report.id} className="rounded-2xl border border-line/[0.08] bg-elevated p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase text-red-500">
                    {report.target_type} #{report.target_id}
                  </span>
                  <span className="text-sm font-bold">{report.reason}</span>
                  <span className="ml-auto text-xs text-muted">
                    by @{report.reporter_username} · {formatRelativeTime(report.created_at)}
                  </span>
                </div>
                {report.details && <p className="mt-2 text-xs text-muted">{report.details}</p>}
                {report.status === "open" && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void resolveReport(report, "dismissed", false)}
                      className="h-8 rounded-full border border-line/[0.12] px-3 text-xs font-bold"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      onClick={() => void resolveReport(report, "resolved", false)}
                      className="h-8 rounded-full bg-primary px-3 text-xs font-bold text-white"
                    >
                      Mark resolved
                    </button>
                    {["post", "reel", "comment"].includes(report.target_type) && (
                      <button
                        type="button"
                        onClick={() => void resolveReport(report, "resolved", true)}
                        className="inline-flex h-8 items-center gap-1 rounded-full bg-red-500 px-3 text-xs font-bold text-white"
                      >
                        <Trash2 size={12} /> Remove {report.target_type}
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
            {reports.length === 0 && <p className="py-10 text-center text-sm text-muted">No {reportFilter === "all" ? "" : reportFilter} reports.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
