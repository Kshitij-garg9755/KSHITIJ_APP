import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Flag,
  Heart,
  MapPin,
  MoreHorizontal,
  Music,
  Pencil,
  Pin,
  User,
  X,
} from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { CaptionText } from "@/social/CaptionText";
import { PostActions } from "@/social/PostActions";
import { socialApi, type SocialPost } from "@/social/api";
import { formatRelativeTime } from "@/social/formatRelativeTime";
import { seekVideoPreviewFrame } from "@/social/seekVideoPreviewFrame";

export function PostCard({
  post,
  currentUserId,
  onDeleted,
  onHidden,
  onShareToMessages,
}: {
  post: SocialPost;
  currentUserId?: number;
  onDeleted?: () => void;
  onHidden?: (postId: number) => void;
  onShareToMessages?: () => void;
}) {
  const isMine = post.author_id === currentUserId;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playbackError, setPlaybackError] = useState("");
  const [localPost, setLocalPost] = useState(post);
  const [heartBurst, setHeartBurst] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(post.caption);
  const [savingCaption, setSavingCaption] = useState(false);
  const [captionError, setCaptionError] = useState("");
  const [reportStatus, setReportStatus] = useState("");
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);

  const mediaItems =
    localPost.media_items && localPost.media_items.length > 0
      ? localPost.media_items
      : localPost.media_url && localPost.media_type
        ? [{ url: localPost.media_url, type: localPost.media_type }]
        : [];
  const activeSlide = mediaItems[slideIndex] ?? mediaItems[0] ?? null;

  useEffect(() => {
    setLocalPost(post);
    setCaptionDraft(post.caption);
  }, [post]);

  useEffect(() => {
    const video = videoRef.current;
    if (post.kind !== "reel" || !video) return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          video.muted = true;
          video
            .play()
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
      },
      { threshold: [0, 0.6] },
    );
    observer.observe(video);
    return () => {
      active = false;
      observer.disconnect();
      video.pause();
    };
  }, [post.id, post.kind, slideIndex]);

  async function saveCaption() {
    if (savingCaption) return;
    setSavingCaption(true);
    setCaptionError("");
    try {
      const updated = await socialApi.updatePostCaption(localPost.id, captionDraft.trim());
      setLocalPost((current) => ({ ...current, caption: updated.caption }));
      setEditing(false);
    } catch (requestError) {
      setCaptionError(requestError instanceof Error ? requestError.message : "Could not update caption.");
    } finally {
      setSavingCaption(false);
    }
  }

  async function togglePin() {
    setMenuOpen(false);
    const nextPinned = !localPost.pinned;
    try {
      const result = nextPinned
        ? await socialApi.pinPost(localPost.id)
        : await socialApi.unpinPost(localPost.id);
      setLocalPost((current) => ({ ...current, pinned: result.pinned }));
      setReportStatus(result.pinned ? "Pinned to your profile." : "Unpinned from profile.");
    } catch (requestError) {
      setReportStatus(requestError instanceof Error ? requestError.message : "Could not update pin.");
    }
    window.setTimeout(() => setReportStatus(""), 2500);
  }

  async function archiveThisPost() {
    setMenuOpen(false);
    try {
      await socialApi.archivePost(localPost.id);
      onDeleted?.();
    } catch (requestError) {
      setReportStatus(requestError instanceof Error ? requestError.message : "Could not archive post.");
      window.setTimeout(() => setReportStatus(""), 2500);
    }
  }

  async function hideThisPost() {
    setMenuOpen(false);
    try {
      await socialApi.hidePost(localPost.id);
      onHidden?.(localPost.id);
    } catch (requestError) {
      setReportStatus(requestError instanceof Error ? requestError.message : "Could not hide post.");
      window.setTimeout(() => setReportStatus(""), 2500);
    }
  }

  async function reportPost(reason: string) {
    setMenuOpen(false);
    try {
      const result = await socialApi.createReport({
        target_type: localPost.kind,
        target_id: localPost.id,
        reason,
      });
      setReportStatus(result.duplicate ? "Already reported for review." : "Thanks — report submitted for review.");
    } catch (requestError) {
      setReportStatus(requestError instanceof Error ? requestError.message : "Could not submit report.");
    }
    window.setTimeout(() => setReportStatus(""), 3000);
  }

  async function handleDoubleTapLike() {
    setHeartBurst(true);
    window.setTimeout(() => setHeartBurst(false), 750);
    if (localPost.liked_by_me) return;
    setLocalPost((current) => ({ ...current, liked_by_me: true, like_count: current.like_count + 1 }));
    try {
      const result = await socialApi.likePost(localPost.id);
      setLocalPost((current) => ({ ...current, liked_by_me: result.liked, like_count: result.like_count }));
    } catch {
      setLocalPost((current) => ({ ...current, liked_by_me: false, like_count: Math.max(0, current.like_count - 1) }));
    }
  }

  const isLongCaption = localPost.caption.length > 130 || localPost.caption.split("\n").length > 3;
  const shownCaption =
    !captionExpanded && isLongCaption ? `${localPost.caption.slice(0, 125).trimEnd()}…` : localPost.caption;

  return (
    <article
      id={`post-${post.id}`}
      className="surface-lift overflow-hidden rounded-[26px] border border-line/[0.09] bg-surface shadow-[0_12px_36px_rgba(0,0,0,0.12)]"
    >
      <header className="flex items-center gap-3 px-4 py-3.5">
        <Link to={`/profile/${encodeURIComponent(post.author_username)}`} aria-label={`${post.author_name}'s profile`}>
          <ProfileAvatar name={post.author_name} avatarUrl={post.author_avatar_url} size="sm" ring />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Link
              to={`/profile/${encodeURIComponent(post.author_username)}`}
              className="inline-flex items-center gap-1 truncate text-sm font-extrabold hover:underline"
            >
              <span className="truncate">{isMine ? "You" : post.author_name}</span>
              {localPost.author_is_verified && (
                <BadgeCheck size={14} className="shrink-0 text-sky-500" aria-label="Verified" />
              )}
            </Link>
            {localPost.pinned && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                <Pin size={10} /> Pinned
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
            <span className="capitalize">{post.kind}</span>
            {localPost.location && (
              <span className="inline-flex items-center gap-0.5 truncate">
                · <MapPin size={11} className="text-primary" /> {localPost.location}
              </span>
            )}
          </div>
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            className="grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-elevated hover:text-ink"
            aria-label="Post options"
          >
            <MoreHorizontal size={21} />
          </button>
          {menuOpen && isMine && (
            <div className="animate-sheet-up absolute right-0 top-10 z-20 w-44 rounded-2xl border border-line/[0.10] bg-surface p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setEditing(true);
                  setCaptionDraft(localPost.caption);
                  setCaptionError("");
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold hover:bg-elevated"
              >
                <Pencil size={14} /> Edit caption
              </button>
              <button
                type="button"
                onClick={() => void togglePin()}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold hover:bg-elevated"
              >
                <Pin size={14} /> {localPost.pinned ? "Unpin post" : "Pin to profile"}
              </button>
              <button
                type="button"
                onClick={() => void archiveThisPost()}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold text-amber-500 hover:bg-amber-500/10"
              >
                <Archive size={14} /> Archive
              </button>
            </div>
          )}
          {menuOpen && !isMine && (
            <div className="animate-sheet-up absolute right-0 top-10 z-20 w-52 rounded-2xl border border-line/[0.10] bg-surface p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => void hideThisPost()}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold hover:bg-elevated"
              >
                <EyeOff size={14} /> Not interested / Hide
              </button>
              <div className="my-1 border-t border-line/[0.08]" />
              <p className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-muted">Report {localPost.kind}</p>
              {["Spam", "Harassment", "Inappropriate content", "Copyright"].map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => void reportPost(reason)}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-red-500 hover:bg-red-500/10"
                >
                  <Flag size={13} /> {reason}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Music strip */}
      {localPost.music_title && (
        <div className="mx-4 mb-2 inline-flex max-w-[calc(100%-2rem)] items-center gap-1.5 rounded-full bg-gradient-to-r from-primary/12 via-fuchsia-500/10 to-secondary/10 px-3 py-1 text-[11px] font-bold text-ink">
          <Music size={12} className="shrink-0 text-fuchsia-400" />
          <span className="truncate">{localPost.music_title}</span>
        </div>
      )}

      {/* Media / Carousel */}
      {activeSlide && (
        <div className="relative select-none bg-black" onDoubleClick={() => void handleDoubleTapLike()}>
          {activeSlide.type.startsWith("video/") ? (
            <video
              ref={videoRef}
              key={activeSlide.url}
              src={activeSlide.url}
              controls
              muted={post.kind === "reel"}
              loop={post.kind === "reel"}
              playsInline
              preload="metadata"
              onLoadedMetadata={(event) => seekVideoPreviewFrame(event.currentTarget)}
              onPlay={() => setPlaybackError("")}
              className="max-h-[78vh] w-full bg-black object-contain"
              aria-label={`Video posted by ${post.author_name}`}
            />
          ) : (
            <img
              key={activeSlide.url}
              src={activeSlide.url}
              alt={`Post by ${post.author_name}`}
              loading="lazy"
              decoding="async"
              className="max-h-[78vh] w-full bg-elevated object-contain"
            />
          )}

          {mediaItems.length > 1 && (
            <>
              <span className="absolute right-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-md">
                {slideIndex + 1}/{mediaItems.length}
              </span>
              {slideIndex > 0 && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setSlideIndex((cur) => Math.max(0, cur - 1));
                  }}
                  aria-label="Previous slide"
                  className="absolute left-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/75"
                >
                  <ChevronLeft size={19} />
                </button>
              )}
              {slideIndex < mediaItems.length - 1 && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setSlideIndex((cur) => Math.min(mediaItems.length - 1, cur + 1));
                  }}
                  aria-label="Next slide"
                  className="absolute right-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/75"
                >
                  <ChevronRight size={19} />
                </button>
              )}
              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5 rounded-full bg-black/40 px-2.5 py-1.5 backdrop-blur-sm">
                {mediaItems.map((item, idx) => (
                  <button
                    key={item.url}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setSlideIndex(idx);
                    }}
                    aria-label={`Slide ${idx + 1}`}
                    className={`h-1.5 rounded-full transition-all ${idx === slideIndex ? "w-4 bg-white" : "w-1.5 bg-white/50"}`}
                  />
                ))}
              </div>
            </>
          )}

          {heartBurst && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <Heart size={96} className="animate-heart-pop text-rose-500 drop-shadow-[0_10px_28px_rgba(0,0,0,0.6)]" fill="currentColor" />
            </div>
          )}
        </div>
      )}

      {playbackError && <p role="status" className="bg-black/70 px-4 py-2 text-xs text-white/80">{playbackError}</p>}

      {!activeSlide && localPost.caption && !editing && (
        <div
          onDoubleClick={() => void handleDoubleTapLike()}
          className="relative flex min-h-48 select-none items-center justify-center bg-gradient-to-br from-primary/15 via-surface to-fuchsia-500/10 px-8 py-10 text-center"
        >
          <p className="whitespace-pre-wrap text-xl font-semibold leading-8">
            <CaptionText text={localPost.caption} />
          </p>
          {heartBurst && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <Heart size={92} className="animate-heart-pop text-rose-500 drop-shadow-lg" fill="currentColor" />
            </div>
          )}
        </div>
      )}

      {editing && (
        <div className="px-4 pb-3 pt-3">
          <textarea
            value={captionDraft}
            onChange={(event) => setCaptionDraft(event.target.value)}
            maxLength={2200}
            rows={3}
            className="w-full rounded-xl border border-line/[0.12] bg-canvas p-3 text-sm outline-none focus:border-primary"
            placeholder="Write a caption…"
          />
          {captionError && <p role="alert" className="mt-1 text-xs text-red-500">{captionError}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={savingCaption}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-elevated px-3 text-xs font-bold"
            >
              <X size={14} /> Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveCaption()}
              disabled={savingCaption}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-primary px-3 text-xs font-bold text-white disabled:opacity-50"
            >
              <Check size={14} /> {savingCaption ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}

      {localPost.caption && activeSlide && !editing && (
        <p className="whitespace-pre-wrap px-4 pb-1 pt-3 text-sm leading-6">
          <Link to={`/profile/${encodeURIComponent(post.author_username)}`} className="mr-1.5 font-extrabold">
            {isMine ? "You" : post.author_name}
          </Link>
          <CaptionText text={shownCaption} />
          {isLongCaption && (
            <button
              type="button"
              onClick={() => setCaptionExpanded((v) => !v)}
              className="ml-1.5 text-xs font-bold text-muted hover:text-ink"
            >
              {captionExpanded ? "less" : "more"}
            </button>
          )}
        </p>
      )}

      {/* Tagged Users */}
      {localPost.tagged_users && localPost.tagged_users.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pb-1.5 pt-1">
          {localPost.tagged_users.map((tagUser) => (
            <Link
              key={tagUser}
              to={`/profile/${encodeURIComponent(tagUser)}`}
              className="inline-flex items-center gap-1 rounded-full bg-elevated px-2.5 py-0.5 text-[11px] font-bold text-sky-400 hover:bg-primary/15"
            >
              <User size={10} /> @{tagUser}
            </Link>
          ))}
        </div>
      )}

      {reportStatus && (
        <p role="status" className="mx-4 my-2 rounded-xl bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">
          {reportStatus}
        </p>
      )}

      <div className="pt-2">
        <PostActions post={localPost} onDeleted={onDeleted} onShareToMessages={onShareToMessages} />
      </div>
      <time
        dateTime={new Date(post.created_at * 1000).toISOString()}
        className="block px-4 pb-4 text-[10px] font-semibold uppercase tracking-wider text-muted"
      >
        {formatRelativeTime(post.created_at)}
      </time>
    </article>
  );
}
