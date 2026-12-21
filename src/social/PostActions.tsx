import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Bookmark, Heart, MessageCircle, Send } from "lucide-react";
import { Link } from "react-router-dom";
import { socialApi, type PostComment, type SocialPost } from "@/social/api";
import { PostDeleteButton } from "@/social/PostDeleteButton";

export function PostActions({ post, dark = false, onDeleted, onShareToMessages }: {
  post: SocialPost;
  dark?: boolean;
  onDeleted?: () => void;
  onShareToMessages?: () => void;
}) {
  const [liked, setLiked] = useState(post.liked_by_me);
  const [likeCount, setLikeCount] = useState(post.like_count);
  const [saved, setSaved] = useState(Boolean(post.saved_by_me));
  const [commentCount, setCommentCount] = useState(post.comment_count);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [error, setError] = useState("");
  const [shareMessage, setShareMessage] = useState("");

  useEffect(() => {
    setLiked(post.liked_by_me);
    setLikeCount(post.like_count);
    setSaved(Boolean(post.saved_by_me));
    setCommentCount(post.comment_count);
  }, [post.id, post.liked_by_me, post.like_count, post.saved_by_me, post.comment_count]);

  useEffect(() => {
    if (!commentsOpen) return;
    let active = true;
    socialApi.listComments(post.id)
      .then(({ comments: loadedComments }) => {
        if (active) setComments(loadedComments);
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load comments.");
      });
    return () => {
      active = false;
    };
  }, [commentsOpen, post.id]);

  async function toggleLike() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = liked
        ? await socialApi.unlikePost(post.id)
        : await socialApi.likePost(post.id);
      setLiked(result.liked);
      setLikeCount(result.like_count);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update like.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleSave() {
    if (saveBusy) return;
    setSaveBusy(true);
    setError("");
    try {
      const result = saved
        ? await socialApi.unsavePost(post.id)
        : await socialApi.savePost(post.id);
      setSaved(result.saved);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update saved state.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const { comment } = await socialApi.addComment(post.id, draft.trim());
      setComments((items) => [...items, comment]);
      setCommentCount((count) => count + 1);
      setDraft("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not add comment.");
    } finally {
      setBusy(false);
    }
  }

  async function sharePost() {
    const url = `${window.location.origin}/?post=${post.id}`;
    setShareMessage("");
    try {
      if (navigator.share) {
        await navigator.share({ title: "KSHITIJ post", text: post.caption, url });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setShareMessage("Post link copied.");
      } else {
        throw new Error("Sharing is not supported on this device.");
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      setError(shareError instanceof Error ? shareError.message : "Could not share this post.");
    }
  }

  return (
    <div className={`px-4 pb-4 ${dark ? "text-white" : ""}`}>
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => void toggleLike()} disabled={busy} className={liked ? "text-rose-500" : dark ? "text-white" : "text-ink"} aria-label={liked ? "Unlike post" : "Like post"}>
          <Heart size={23} fill={liked ? "currentColor" : "none"} />
        </button>
        <button type="button" onClick={() => setCommentsOpen((open) => !open)} className={dark ? "text-white" : "text-ink"} aria-label="View comments">
          <MessageCircle size={23} />
        </button>
        <button type="button" onClick={() => void sharePost()} className={dark ? "text-white" : "text-ink"} aria-label="Share post">
          <Send size={21} />
        </button>
        {onShareToMessages && (
          <button type="button" onClick={onShareToMessages} className={dark ? "text-white" : "text-ink"} aria-label="Share in messages">
            <MessageCircle size={21} />
          </button>
        )}
        <button
          type="button"
          onClick={() => void toggleSave()}
          disabled={saveBusy}
          className={`ml-auto ${saved ? "text-primary" : dark ? "text-white" : "text-ink"}`}
          aria-label={saved ? "Remove from saved" : "Save post"}
          aria-pressed={saved}
        >
          <Bookmark size={22} fill={saved ? "currentColor" : "none"} />
        </button>
        <PostDeleteButton post={post} dark={dark} onDeleted={onDeleted} />
      </div>

      <p className="mt-2 text-xs font-bold">{likeCount} {likeCount === 1 ? "like" : "likes"}</p>
      <button type="button" onClick={() => setCommentsOpen((open) => !open)} className={`mt-1 text-xs ${dark ? "text-white/65" : "text-muted"}`}>
        {commentCount ? `View all ${commentCount} comments` : "Add a comment"}
      </button>
      {shareMessage && <p role="status" className="mt-2 text-xs text-primary">{shareMessage}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-red-500">{error}</p>}

      {commentsOpen && (
        <section className={`mt-3 border-t pt-3 ${dark ? "border-white/20" : "border-line/[0.08]"}`} aria-label="Comments">
          <div className="max-h-48 space-y-3 overflow-y-auto">
            {comments.map((comment) => (
              <p key={comment.id} className="text-xs leading-5">
                <Link to={`/profile/${encodeURIComponent(comment.author_username)}`} className={`mr-2 font-bold ${dark ? "text-white" : ""}`}>{comment.author_name}</Link>
                {comment.body}
              </p>
            ))}
            {!comments.length && <p className={`text-xs ${dark ? "text-white/65" : "text-muted"}`}>No comments yet. Start the conversation.</p>}
          </div>
          <form onSubmit={addComment} className="mt-3 flex items-center gap-2">
            <input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={1000} className={`h-10 min-w-0 flex-1 rounded-full px-4 text-xs outline-none ${dark ? "bg-white/10 text-white placeholder:text-white/50" : "bg-elevated"}`} placeholder="Add a comment…" aria-label="Add a comment" />
            <button type="submit" disabled={!draft.trim() || busy} className="text-xs font-bold text-primary disabled:opacity-50">Post</button>
          </form>
        </section>
      )}
    </div>
  );
}
