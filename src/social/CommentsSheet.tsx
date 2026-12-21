import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CornerDownRight, Heart, Trash2, X } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { useAuth } from "@/auth/useAuth";
import { CaptionText } from "@/social/CaptionText";
import { socialApi, type PostComment, type SocialPost } from "@/social/api";
import { formatRelativeTime } from "@/social/formatRelativeTime";

const QUICK_EMOJIS = ["❤️", "🔥", "😍", "👏", "😂", "😮", "💯", "✨"];

export function CommentsSheet({
  post,
  onClose,
  onCountChange,
}: {
  post: SocialPost;
  onClose: () => void;
  onCountChange: (count: number) => void;
}) {
  const { user } = useAuth();
  const [comments, setComments] = useState<PostComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<PostComment | null>(null);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    socialApi
      .listComments(post.id)
      .then(({ comments: loaded }) => {
        if (active) {
          setComments(loaded);
          onCountChange(loaded.length);
        }
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load comments.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [post.id, onCountChange]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      const { comment } = await socialApi.addComment(post.id, trimmed, replyTo?.parent_id || replyTo?.id);
      setComments((items) => {
        const next = [...items, comment];
        onCountChange(next.length);
        return next;
      });
      setDraft("");
      setReplyTo(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not post comment.");
    } finally {
      setBusy(false);
    }
  }

  async function removeComment(commentId: number) {
    if (deletingId !== null) return;
    setDeletingId(commentId);
    setError("");
    try {
      await socialApi.deleteComment(commentId);
      setComments((items) => {
        const next = items.filter((item) => item.id !== commentId && item.parent_id !== commentId);
        onCountChange(next.length);
        return next;
      });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not delete comment.");
    } finally {
      setDeletingId(null);
    }
  }

  async function toggleCommentLike(comment: PostComment) {
    const nextLiked = !comment.liked_by_me;
    const prevCount = comment.like_count ?? 0;
    setComments((items) =>
      items.map((item) =>
        item.id === comment.id
          ? { ...item, liked_by_me: nextLiked, like_count: Math.max(0, prevCount + (nextLiked ? 1 : -1)) }
          : item,
      ),
    );
    try {
      const result = nextLiked
        ? await socialApi.likeComment(comment.id)
        : await socialApi.unlikeComment(comment.id);
      setComments((items) =>
        items.map((item) =>
          item.id === comment.id
            ? { ...item, liked_by_me: result.liked, like_count: result.like_count }
            : item,
        ),
      );
    } catch {
      setComments((items) =>
        items.map((item) =>
          item.id === comment.id ? { ...item, liked_by_me: !nextLiked, like_count: prevCount } : item,
        ),
      );
    }
  }

  function appendEmoji(emoji: string) {
    setDraft((current) => `${current}${emoji}`);
    inputRef.current?.focus();
  }

  const topLevel = comments.filter((c) => !c.parent_id);
  const repliesMap = new Map<number, PostComment[]>();
  for (const c of comments) {
    if (c.parent_id) {
      const list = repliesMap.get(c.parent_id) ?? [];
      list.push(c);
      repliesMap.set(c.parent_id, list);
    }
  }

  function renderComment(comment: PostComment, isReply = false) {
    const canDelete = user?.id === comment.author_id || user?.id === post.author_id;
    return (
      <div key={comment.id} className={`group flex items-start gap-2.5 ${isReply ? "ml-9 border-l-2 border-line/[0.10] pl-3" : ""}`}>
        <Link to={`/profile/${encodeURIComponent(comment.author_username)}`} onClick={onClose} className="shrink-0">
          <ProfileAvatar name={comment.author_name} avatarUrl={comment.author_avatar_url} size="sm" className={isReply ? "h-7 w-7" : ""} />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-5">
            <Link to={`/profile/${encodeURIComponent(comment.author_username)}`} onClick={onClose} className="mr-1.5 font-bold hover:underline">
              {comment.author_username}
            </Link>
            <CaptionText text={comment.body} />
          </p>
          <p className="mt-0.5 flex items-center gap-3 text-[11px] text-muted">
            <span>{formatRelativeTime(comment.created_at)}</span>
            {(comment.like_count ?? 0) > 0 && (
              <span className="font-semibold">
                {comment.like_count} {comment.like_count === 1 ? "like" : "likes"}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setReplyTo(comment);
                inputRef.current?.focus();
              }}
              className="font-bold hover:text-ink"
            >
              Reply
            </button>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => void toggleCommentLike(comment)}
            aria-label={comment.liked_by_me ? "Unlike comment" : "Like comment"}
            className={`grid h-7 w-7 place-items-center rounded-full transition active:scale-90 ${comment.liked_by_me ? "text-rose-500" : "text-muted hover:text-ink"}`}
          >
            <Heart size={13} fill={comment.liked_by_me ? "currentColor" : "none"} />
          </button>
          {canDelete && (
            <button
              type="button"
              onClick={() => void removeComment(comment.id)}
              disabled={deletingId === comment.id}
              aria-label="Delete comment"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted opacity-70 transition hover:bg-red-500/10 hover:text-red-500 hover:opacity-100 disabled:opacity-40"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>
    );
  }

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
        aria-labelledby="comments-sheet-title"
        className="animate-sheet-up flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-line/[0.10] bg-surface shadow-2xl sm:max-w-md sm:rounded-[26px]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-muted/35 sm:hidden" aria-hidden="true" />
        <header className="flex h-12 items-center border-b border-line/[0.08] px-4">
          <h2 id="comments-sheet-title" className="text-sm font-extrabold">
            Comments {comments.length > 0 && <span className="ml-1 text-xs font-semibold text-muted">({comments.length})</span>}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            className="ml-auto grid h-8 w-8 place-items-center rounded-full bg-elevated text-muted hover:text-ink"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {error && <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-500">{error}</p>}
          {loading && <p className="py-10 text-center text-sm text-muted">Loading comments…</p>}
          {!loading && comments.length === 0 && (
            <div className="py-12 text-center">
              <p className="text-base font-extrabold">No comments yet</p>
              <p className="mt-1 text-xs text-muted">Start the conversation below.</p>
            </div>
          )}
          <div className="space-y-4">
            {topLevel.map((comment) => (
              <div key={comment.id} className="space-y-3">
                {renderComment(comment, false)}
                {(repliesMap.get(comment.id) ?? []).map((reply) => renderComment(reply, true))}
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-line/[0.08] bg-surface px-3 pb-3 pt-2">
          {replyTo && (
            <div className="mb-2 flex items-center gap-2 rounded-xl bg-elevated px-3 py-1.5 text-xs">
              <CornerDownRight size={13} className="text-primary" />
              <span className="flex-1 truncate text-muted">
                Replying to <b className="text-ink">@{replyTo.author_username}</b>
              </span>
              <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="text-muted hover:text-ink">
                <X size={13} />
              </button>
            </div>
          )}
          <div className="no-scrollbar mb-2 flex gap-1 overflow-x-auto px-1">
            {QUICK_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => appendEmoji(emoji)}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-lg transition hover:scale-110 hover:bg-elevated"
                aria-label={`Insert ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
          <form onSubmit={submitComment} className="flex items-center gap-2">
            <input
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={1000}
              placeholder={replyTo ? `Reply to @${replyTo.author_username}…` : "Add a comment…"}
              aria-label="Add a comment"
              className="h-10 min-w-0 flex-1 rounded-full bg-elevated px-4 text-sm outline-none placeholder:text-muted"
            />
            <button
              type="submit"
              disabled={!draft.trim() || busy}
              className="h-10 rounded-full bg-primary px-4 text-xs font-extrabold text-white disabled:opacity-40"
            >
              {busy ? "…" : "Post"}
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
