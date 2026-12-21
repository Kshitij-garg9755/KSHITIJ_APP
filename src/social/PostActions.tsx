import { useEffect, useState } from "react";
import { Bookmark, Eye, Heart, Link2, MessageCircle, Repeat2, Send } from "lucide-react";
import { CommentsSheet } from "@/social/CommentsSheet";
import { LikesModal } from "@/social/LikesModal";
import { socialApi, type SocialPost } from "@/social/api";
import { PostDeleteButton } from "@/social/PostDeleteButton";

export function PostActions({ post, dark = false, onDeleted, onShareToMessages }: {
  post: SocialPost;
  dark?: boolean;
  onDeleted?: () => void;
  onShareToMessages?: () => void;
}) {
  const [liked, setLiked] = useState(post.liked_by_me);
  const [likeCount, setLikeCount] = useState(post.like_count);
  const [reposted, setReposted] = useState(Boolean(post.reposted_by_me));
  const [repostCount, setRepostCount] = useState(post.repost_count ?? 0);
  const [saved, setSaved] = useState(Boolean(post.saved_by_me));
  const [commentCount, setCommentCount] = useState(post.comment_count);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [likesOpen, setLikesOpen] = useState(false);
  const [bounceLike, setBounceLike] = useState(false);
  const [bounceSave, setBounceSave] = useState(false);
  const [error, setError] = useState("");
  const [shareMessage, setShareMessage] = useState("");

  useEffect(() => {
    setLiked(post.liked_by_me);
    setLikeCount(post.like_count);
    setReposted(Boolean(post.reposted_by_me));
    setRepostCount(post.repost_count ?? 0);
    setSaved(Boolean(post.saved_by_me));
    setCommentCount(post.comment_count);
  }, [post.id, post.liked_by_me, post.like_count, post.reposted_by_me, post.repost_count, post.saved_by_me, post.comment_count]);

  function showShareStatus(message: string) {
    setShareMessage(message);
    window.setTimeout(() => {
      setShareMessage((current) => (current === message ? "" : current));
    }, 2200);
  }

  async function toggleLike() {
    const nextLiked = !liked;
    const prevCount = likeCount;
    setLiked(nextLiked);
    setLikeCount(Math.max(0, prevCount + (nextLiked ? 1 : -1)));
    setBounceLike(true);
    window.setTimeout(() => setBounceLike(false), 340);
    setError("");
    try {
      const result = nextLiked
        ? await socialApi.likePost(post.id)
        : await socialApi.unlikePost(post.id);
      setLiked(result.liked);
      setLikeCount(result.like_count);
    } catch (requestError) {
      setLiked(!nextLiked);
      setLikeCount(prevCount);
      setError(requestError instanceof Error ? requestError.message : "Could not update like.");
    }
  }

  async function toggleRepost() {
    const next = !reposted;
    const prev = repostCount;
    setReposted(next);
    setRepostCount(Math.max(0, prev + (next ? 1 : -1)));
    showShareStatus(next ? "Reposted to your profile." : "Repost removed.");
    try {
      const result = next
        ? await socialApi.repostPost(post.id)
        : await socialApi.unrepostPost(post.id);
      setReposted(result.reposted);
      setRepostCount(result.repost_count);
    } catch (requestError) {
      setReposted(!next);
      setRepostCount(prev);
      setError(requestError instanceof Error ? requestError.message : "Could not update repost.");
    }
  }

  async function toggleSave() {
    const nextSaved = !saved;
    setSaved(nextSaved);
    setBounceSave(true);
    window.setTimeout(() => setBounceSave(false), 340);
    showShareStatus(nextSaved ? "Saved to your collection." : "Removed from saved.");
    setError("");
    try {
      const result = nextSaved
        ? await socialApi.savePost(post.id)
        : await socialApi.unsavePost(post.id);
      setSaved(result.saved);
    } catch (requestError) {
      setSaved(!nextSaved);
      setError(requestError instanceof Error ? requestError.message : "Could not update saved state.");
    }
  }

  async function sharePost() {
    const url = post.kind === "reel"
      ? `${window.location.origin}/reels?userId=${post.author_id}&post=${post.id}`
      : `${window.location.origin}/?post=${post.id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "KSHITIJ", text: post.caption, url });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        showShareStatus("Link copied!");
      } else {
        throw new Error("Sharing is not supported on this device.");
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      setError(shareError instanceof Error ? shareError.message : "Could not share this post.");
    }
  }

  return (
    <div className={`px-4 pb-3 ${dark ? "text-white" : ""}`}>
      <div className="flex items-center gap-3.5">
        <button
          type="button"
          onClick={() => void toggleLike()}
          className={`transition active:scale-90 ${liked ? "text-rose-500" : dark ? "text-white" : "text-ink"} ${bounceLike ? "animate-like-bounce" : ""}`}
          aria-label={liked ? "Unlike post" : "Like post"}
        >
          <Heart size={23} fill={liked ? "currentColor" : "none"} />
        </button>
        <button
          type="button"
          onClick={() => setCommentsOpen(true)}
          className={`transition active:scale-90 ${dark ? "text-white" : "text-ink"}`}
          aria-label="View comments"
        >
          <MessageCircle size={23} />
        </button>
        <button
          type="button"
          onClick={() => void toggleRepost()}
          className={`inline-flex items-center gap-1 transition active:scale-90 ${reposted ? "text-emerald-500" : dark ? "text-white" : "text-ink"}`}
          aria-label={reposted ? "Undo repost" : "Repost"}
          aria-pressed={reposted}
        >
          <Repeat2 size={22} />
          {repostCount > 0 && <span className="text-xs font-bold">{repostCount}</span>}
        </button>
        {onShareToMessages ? (
          <button
            type="button"
            onClick={onShareToMessages}
            className={`transition active:scale-90 ${dark ? "text-white" : "text-ink"}`}
            aria-label="Share in messages"
          >
            <Send size={21} />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void sharePost()}
            className={`transition active:scale-90 ${dark ? "text-white" : "text-ink"}`}
            aria-label="Share post"
          >
            <Send size={21} />
          </button>
        )}
        {onShareToMessages && (
          <button
            type="button"
            onClick={() => void sharePost()}
            className={`transition active:scale-90 ${dark ? "text-white/85" : "text-muted hover:text-ink"}`}
            aria-label="Copy link"
          >
            <Link2 size={19} />
          </button>
        )}
        <button
          type="button"
          onClick={() => void toggleSave()}
          className={`ml-auto transition active:scale-90 ${saved ? "text-primary" : dark ? "text-white" : "text-ink"} ${bounceSave ? "animate-like-bounce" : ""}`}
          aria-label={saved ? "Remove from saved" : "Save post"}
          aria-pressed={saved}
        >
          <Bookmark size={22} fill={saved ? "currentColor" : "none"} />
        </button>
        <PostDeleteButton post={post} dark={dark} onDeleted={onDeleted} />
      </div>

      <div className="mt-2 flex items-center gap-3 text-xs">
        <button
          type="button"
          onClick={() => setLikesOpen(true)}
          className="font-bold hover:underline"
        >
          {likeCount} {likeCount === 1 ? "like" : "likes"}
        </button>
        {post.kind === "reel" && typeof post.view_count === "number" && (
          <span className={`inline-flex items-center gap-1 ${dark ? "text-white/70" : "text-muted"}`}>
            <Eye size={13} /> {post.view_count} {post.view_count === 1 ? "view" : "views"}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => setCommentsOpen(true)}
        className={`mt-1 text-xs ${dark ? "text-white/65" : "text-muted"} hover:underline`}
      >
        {commentCount ? `View all ${commentCount} ${commentCount === 1 ? "comment" : "comments"}` : "Add a comment…"}
      </button>

      {shareMessage && <p role="status" className="mt-1.5 text-xs font-semibold text-primary">{shareMessage}</p>}
      {error && <p role="alert" className="mt-1.5 text-xs text-red-500">{error}</p>}

      {commentsOpen && (
        <CommentsSheet
          post={post}
          onClose={() => setCommentsOpen(false)}
          onCountChange={setCommentCount}
        />
      )}
      {likesOpen && (
        <LikesModal postId={post.id} onClose={() => setLikesOpen(false)} />
      )}
    </div>
  );
}
