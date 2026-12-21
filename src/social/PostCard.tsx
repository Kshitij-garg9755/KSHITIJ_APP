import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Heart, MoreHorizontal } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { PostActions } from "@/social/PostActions";
import { socialApi, type SocialPost } from "@/social/api";
import { formatRelativeTime } from "@/social/formatRelativeTime";
import { seekVideoPreviewFrame } from "@/social/seekVideoPreviewFrame";

export function PostCard({ post, currentUserId, onDeleted }: { post: SocialPost; currentUserId?: number; onDeleted?: () => void }) {
  const isMine = post.author_id === currentUserId;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playbackError, setPlaybackError] = useState("");
  const [localPost, setLocalPost] = useState(post);
  const [heartBurst, setHeartBurst] = useState(false);

  useEffect(() => {
    setLocalPost(post);
  }, [post]);

  async function handleDoubleTapLike() {
    setHeartBurst(true);
    window.setTimeout(() => setHeartBurst(false), 650);
    if (localPost.liked_by_me) return;
    try {
      const result = await socialApi.likePost(localPost.id);
      setLocalPost((current) => ({ ...current, liked_by_me: result.liked, like_count: result.like_count }));
    } catch {
      // Ignore transient error; user can retry via heart button
    }
  }

  useEffect(() => {
    const video = videoRef.current;
    if (post.kind !== "reel" || !video) return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
        video.muted = true;
        video.play()
          .then(() => {
            if (active) setPlaybackError("");
          })
          .catch((playError: unknown) => {
            if (!active || (playError instanceof DOMException && playError.name === "AbortError")) return;
            setPlaybackError(
              playError instanceof DOMException && playError.name === "NotAllowedError"
                ? "Tap the video to start playback."
                : "This reel could not start playing.",
            );
          });
      } else {
        video.pause();
      }
    }, { threshold: [0, 0.6] });
    observer.observe(video);
    return () => {
      active = false;
      observer.disconnect();
      video.pause();
    };
  }, [post.id, post.kind]);

  return (
    <article id={`post-${post.id}`} className="overflow-hidden rounded-[22px] border border-line/[0.08] bg-surface shadow-sm">
      <header className="flex items-center gap-3 px-4 py-3.5">
        <Link to={`/profile/${encodeURIComponent(post.author_username)}`} aria-label={`${post.author_name}'s profile`}>
          <ProfileAvatar name={post.author_name} avatarUrl={post.author_avatar_url} size="sm" ring />
        </Link>
        <div className="min-w-0 flex-1">
          <Link to={`/profile/${encodeURIComponent(post.author_username)}`} className="truncate text-sm font-bold hover:underline">
            {isMine ? "You" : post.author_name}
          </Link>
          <p className="mt-0.5 text-[11px] capitalize text-muted">{post.kind}</p>
        </div>
        <span className="grid h-9 w-9 place-items-center text-muted" aria-hidden="true"><MoreHorizontal size={21} /></span>
      </header>

      {post.media_url && (
        <div className="relative select-none" onDoubleClick={() => void handleDoubleTapLike()}>
          {post.media_type?.startsWith("video/") && (
            <video
              ref={videoRef}
              src={post.media_url}
              controls
              muted={post.kind === "reel"}
              loop={post.kind === "reel"}
              playsInline
              preload="metadata"
              onLoadedMetadata={(event) => seekVideoPreviewFrame(event.currentTarget)}
              onPlay={() => setPlaybackError("")}
              className="max-h-[80vh] w-full bg-black object-contain"
              aria-label={`Video posted by ${post.author_name}`}
            />
          )}
          {post.media_type?.startsWith("image/") && (
            <img src={post.media_url} alt={`Post by ${post.author_name}`} loading="lazy" decoding="async" className="max-h-[80vh] w-full bg-elevated object-contain" />
          )}
          {heartBurst && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <Heart size={84} className="animate-ping text-white drop-shadow-[0_6px_24px_rgba(0,0,0,0.6)]" fill="currentColor" />
            </div>
          )}
        </div>
      )}
      {playbackError && <p role="status" className="bg-black/70 px-4 py-2 text-xs text-white/80">{playbackError}</p>}
      {!post.media_url && post.caption && (
        <div
          onDoubleClick={() => void handleDoubleTapLike()}
          className="relative flex min-h-48 select-none items-center justify-center bg-gradient-to-br from-primary/10 via-surface to-secondary/10 px-8 py-10 text-center"
        >
          <p className="whitespace-pre-wrap text-xl font-semibold leading-8">{post.caption}</p>
          {heartBurst && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <Heart size={84} className="animate-ping text-rose-500 drop-shadow-lg" fill="currentColor" />
            </div>
          )}
        </div>
      )}

      {post.caption && post.media_url && (
        <p className="whitespace-pre-wrap px-4 pb-2 pt-3 text-sm leading-6">
          <Link to={`/profile/${encodeURIComponent(post.author_username)}`} className="mr-1.5 font-bold">{isMine ? "You" : post.author_name}</Link>
          {post.caption}
        </p>
      )}
      <PostActions post={localPost} onDeleted={onDeleted} />
      <time dateTime={new Date(post.created_at * 1000).toISOString()} className="block px-4 pb-4 text-[10px] uppercase tracking-wide text-muted">
        {formatRelativeTime(post.created_at)}
      </time>
    </article>
  );
}
