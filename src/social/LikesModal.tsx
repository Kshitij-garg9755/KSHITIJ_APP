import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { socialApi, type SocialUser } from "@/social/api";

export function LikesModal({ postId, onClose }: { postId: number; onClose: () => void }) {
  const [users, setUsers] = useState<SocialUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    socialApi.listPostLikes(postId)
      .then(({ users: loaded }) => {
        if (active) setUsers(loaded);
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load likes.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [postId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/65 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="likes-modal-title"
        className="animate-sheet-up flex max-h-[75dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-line/[0.10] bg-surface shadow-2xl sm:max-w-sm sm:rounded-[26px]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-muted/35 sm:hidden" aria-hidden="true" />
        <header className="flex h-12 items-center border-b border-line/[0.08] px-4">
          <h2 id="likes-modal-title" className="text-sm font-extrabold">Likes</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close likes"
            className="ml-auto grid h-8 w-8 place-items-center rounded-full bg-elevated text-muted hover:text-ink"
          >
            <X size={16} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-3">
          {error && <p role="alert" className="m-1 rounded-xl bg-red-500/10 p-3 text-xs text-red-500">{error}</p>}
          {loading && <p className="py-10 text-center text-sm text-muted">Loading…</p>}
          {!loading && users.length === 0 && !error && (
            <p className="py-10 text-center text-sm text-muted">Be the first to like this.</p>
          )}
          {users.map((person) => (
            <Link
              key={person.id}
              to={`/profile/${encodeURIComponent(person.username)}`}
              onClick={onClose}
              className="flex items-center gap-3 rounded-2xl p-2.5 transition hover:bg-elevated"
            >
              <ProfileAvatar name={person.full_name} avatarUrl={person.avatar_url} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{person.full_name}</span>
                <span className="block truncate text-xs text-muted">@{person.username}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
