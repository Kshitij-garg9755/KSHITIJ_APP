import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Heart, Mail, MessageCircle, Trash2, UserPlus, X } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { socialApi, type SocialNotification } from "@/social/api";
import { formatRelativeTime } from "@/social/formatRelativeTime";

type NotificationFilter = "All" | "Follows" | "Likes" | "Comments" | "Messages";
const kindByFilter = { Follows: "follow", Likes: "like", Comments: "comment", Messages: "message" } as const;

export function NotificationsPage() {
  const [notifications, setNotifications] = useState<SocialNotification[]>([]);
  const [filter, setFilter] = useState<NotificationFilter>("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyIds, setBusyIds] = useState<number[]>([]);
  const [resolvingFollowIds, setResolvingFollowIds] = useState<number[]>([]);
  const [deletingIds, setDeletingIds] = useState<number[]>([]);

  useEffect(() => {
    let active = true;
    const refreshNotifications = () => {
      if (document.visibilityState !== "visible") return;
      socialApi.listNotifications()
        .then(({ notifications: loaded }) => {
          if (active) {
            setNotifications(loaded);
            setError("");
          }
        })
        .catch((requestError: unknown) => {
          if (active) setError(requestError instanceof Error ? requestError.message : "Could not load notifications.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };

    refreshNotifications();
    const timer = window.setInterval(refreshNotifications, 15_000);
    document.addEventListener("visibilitychange", refreshNotifications);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshNotifications);
    };
  }, []);

  const filtered = useMemo(() => {
    const kind = filter === "All" ? null : kindByFilter[filter];
    return kind ? notifications.filter((item) => item.kind === kind) : notifications;
  }, [filter, notifications]);

  async function markRead(id: number) {
    const notification = notifications.find((item) => item.id === id);
    if (!notification || notification.read || busyIds.includes(id)) return;
    setBusyIds((ids) => [...ids, id]);
    setError("");
    try {
      await socialApi.markNotificationRead(id);
      setNotifications((items) => items.map((item) => item.id === id ? { ...item, read: true } : item));
      window.dispatchEvent(new Event("notifications:updated"));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not mark notification as read.");
    } finally {
      setBusyIds((ids) => ids.filter((itemId) => itemId !== id));
    }
  }

  async function markAllRead() {
    setError("");
    try {
      await socialApi.markAllNotificationsRead();
      setNotifications((items) => items.map((item) => ({ ...item, read: true })));
      window.dispatchEvent(new Event("notifications:updated"));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not mark notifications as read.");
    }
  }

  async function deleteNotification(id: number) {
    if (deletingIds.includes(id)) return;
    setDeletingIds((ids) => [...ids, id]);
    setError("");
    try {
      await socialApi.deleteNotification(id);
      setNotifications((items) => items.filter((item) => item.id !== id));
      window.dispatchEvent(new Event("notifications:updated"));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not delete notification.");
    } finally {
      setDeletingIds((ids) => ids.filter((itemId) => itemId !== id));
    }
  }

  async function resolveFollowRequest(item: SocialNotification, action: "accept" | "reject") {
    if (!item.actor.follow_request_pending || resolvingFollowIds.includes(item.id)) return;
    setResolvingFollowIds((ids) => [...ids, item.id]);
    setError("");
    try {
      if (action === "accept") {
        await socialApi.acceptFollowRequest(item.actor.id);
        setNotifications((items) => items.map((notification) => notification.id === item.id
          ? {
            ...notification,
            read: true,
            actor: { ...notification.actor, follow_request_pending: false },
          }
          : notification));
      } else {
        await socialApi.rejectFollowRequest(item.actor.id);
        setNotifications((items) => items.filter((notification) => notification.id !== item.id));
      }
      window.dispatchEvent(new Event("notifications:updated"));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : `Could not ${action} follow request.`);
    } finally {
      setResolvingFollowIds((ids) => ids.filter((itemId) => itemId !== item.id));
    }
  }

  return (
    <div className="mx-auto max-w-[720px] px-4 pb-24 pt-5 md:py-8">
      <header className="mb-5 flex items-center">
        <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Inbox</p><h1 className="mt-1 text-2xl font-extrabold">Notifications</h1></div>
        <button onClick={() => void markAllRead()} disabled={!notifications.some((item) => !item.read)} className="ml-auto text-sm font-bold text-primary disabled:opacity-50">Mark all read</button>
      </header>
      {error && <p role="alert" className="mb-4 rounded-2xl bg-red-500/10 p-4 text-sm text-red-500">{error}</p>}
      <div className="no-scrollbar mb-5 flex gap-2 overflow-x-auto">
        {(["All", "Follows", "Likes", "Comments", "Messages"] as const).map((item) => (
          <button key={item} onClick={() => setFilter(item)} className={`h-9 shrink-0 rounded-full px-4 text-sm font-bold ${filter === item ? "bg-primary text-white" : "border border-line/[0.10] text-muted"}`}>{item}</button>
        ))}
      </div>
      <section className="overflow-hidden rounded-[20px] border border-line/[0.08] bg-surface" aria-label="Your notifications">
        {loading && <p className="p-8 text-center text-sm text-muted">Loading notifications…</p>}
        {!loading && filtered.map((item) => {
          const Icon = item.kind === "follow" ? UserPlus : item.kind === "like" ? Heart : item.kind === "message" ? Mail : MessageCircle;
          const isFollowRequest = item.kind === "follow" && item.actor.follow_request_pending;
          const detail = isFollowRequest ? "requested to follow you" : item.kind === "follow" ? "started following you" : item.kind === "like" ? "liked your post" : item.kind === "message" ? "sent you a message" : "commented on your post";
          const href = item.kind === "message" && item.actor.is_following
            ? `/messages?userId=${item.actor.id}`
            : item.post_id ? `/?post=${item.post_id}` : `/profile/${encodeURIComponent(item.actor.username)}`;
          return (
            <div key={item.id} className={`flex items-center border-b border-line/[0.07] last:border-0 ${item.read ? "opacity-70" : "bg-primary/[0.035]"}`}>
              <Link to={href} onClick={() => void markRead(item.id)} className="flex min-w-0 flex-1 items-center px-4 py-4">
                <span className="relative shrink-0">
                  <ProfileAvatar name={item.actor.full_name} avatarUrl={item.actor.avatar_url} size="md" />
                  <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full border-2 border-surface bg-primary text-white"><Icon size={12} /></span>
                </span>
                <span className="ml-3 min-w-0 flex-1 text-sm leading-5"><b>{item.actor.full_name}</b> {detail}<span className="mt-1 block text-xs text-muted">{formatRelativeTime(item.created_at)}</span></span>
                {!item.read && <span className="ml-3 h-2 w-2 shrink-0 rounded-full bg-primary" />}
              </Link>
              {isFollowRequest && (
                <div className="mr-2 flex shrink-0 gap-1">
                  <button
                    type="button"
                    onClick={() => void resolveFollowRequest(item, "accept")}
                    disabled={resolvingFollowIds.includes(item.id)}
                    aria-label={`Accept follow request from ${item.actor.full_name}`}
                    className="inline-flex h-9 items-center gap-1 rounded-full bg-primary px-3 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <Check size={14} /> Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => void resolveFollowRequest(item, "reject")}
                    disabled={resolvingFollowIds.includes(item.id)}
                    aria-label={`Reject follow request from ${item.actor.full_name}`}
                    className="inline-flex h-9 items-center gap-1 rounded-full border border-line/[0.12] px-3 text-xs font-bold text-muted hover:bg-elevated disabled:opacity-50"
                  >
                    <X size={14} /> Reject
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => void deleteNotification(item.id)}
                disabled={deletingIds.includes(item.id) || resolvingFollowIds.includes(item.id)}
                aria-label={`Delete notification from ${item.actor.full_name}`}
                title="Delete notification"
                className="mr-3 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted transition hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
              >
                <Trash2 size={16} />
              </button>
            </div>
          );
        })}
        {!loading && filtered.length === 0 && <p className="p-10 text-center text-sm text-muted">No notifications in this category.</p>}
      </section>
    </div>
  );
}
