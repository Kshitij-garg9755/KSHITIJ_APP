import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Clapperboard, Heart, LoaderCircle, MessageCircle, RefreshCw, Volume2, VolumeX, X } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { CaptionText } from "@/social/CaptionText";
import { PostActions } from "@/social/PostActions";
import { socialApi, type MessageUser, type SocialPost } from "@/social/api";

export function ReelsPage() {
  const [reels, setReels] = useState<SocialPost[]>([]);
  const [index, setIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const [playbackLoading, setPlaybackLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [heartBurstId, setHeartBurstId] = useState<number | null>(null);
  const [shareReel, setShareReel] = useState<SocialPost | null>(null);
  const [shareUsers, setShareUsers] = useState<MessageUser[]>([]);
  const [shareRecipientId, setShareRecipientId] = useState<number | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareSending, setShareSending] = useState(false);
  const [shareError, setShareError] = useState("");
  const [shareFeedback, setShareFeedback] = useState("");
  const [searchParams] = useSearchParams();
  const requestedPost = searchParams.get("post");
  const listRef = useRef<HTMLDivElement>(null);
  const videosRef = useRef(new Map<number, HTMLVideoElement>());
  const activeReelIdRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    let active = true;
    const requestedUserId = Number(searchParams.get("userId"));
    const authorId = Number.isInteger(requestedUserId) && requestedUserId > 0 ? requestedUserId : undefined;
    socialApi.listPosts("reel", authorId, undefined, undefined, 15)
      .then(async ({ posts, has_more }) => {
        const requestedId = Number(requestedPost);
        if (Number.isInteger(requestedId) && requestedId > 0 && !posts.some((reel) => reel.id === requestedId)) {
          const { posts: requestedReel } = await socialApi.listPosts("reel", authorId, requestedId);
          if (active) {
            setReels([...posts, ...requestedReel]);
            setHasMore(Boolean(has_more));
          }
          return;
        }
        if (active) {
          setReels(posts);
          setHasMore(Boolean(has_more));
        }
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load reels.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestedPost, searchParams]);

  useEffect(() => {
    if (!reels.length) return;
    const requestedId = Number(requestedPost);
    if (Number.isInteger(requestedId) && requestedId > 0) {
      const requestedIndex = reels.findIndex((reel) => reel.id === requestedId);
      if (requestedIndex >= 0) setIndex(requestedIndex);
    }
  }, [reels, requestedPost]);

  useEffect(() => {
    const root = listRef.current;
    if (!root || !reels.length) return;
    let settleTimer: number | undefined;
    const activateMostVisibleReel = () => {
      const rootBounds = root.getBoundingClientRect();
      const rootCenter = rootBounds.top + rootBounds.height / 2;
      let activeIndex = -1;
      let closestDistance = Number.POSITIVE_INFINITY;
      root.querySelectorAll<HTMLElement>("[data-index]").forEach((item) => {
        const bounds = item.getBoundingClientRect();
        if (bounds.bottom <= rootBounds.top || bounds.top >= rootBounds.bottom) return;
        const itemIndex = Number(item.dataset.index);
        const distance = Math.abs(bounds.top + bounds.height / 2 - rootCenter);
        if (Number.isInteger(itemIndex) && distance < closestDistance) {
          activeIndex = itemIndex;
          closestDistance = distance;
        }
      });
      if (activeIndex >= 0) setIndex((current) => current === activeIndex ? current : activeIndex);
    };
    const handleScroll = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(activateMostVisibleReel, 120);
    };
    root.addEventListener("scroll", handleScroll, { passive: true });
    root.addEventListener("scrollend", activateMostVisibleReel);
    activateMostVisibleReel();
    return () => {
      window.clearTimeout(settleTimer);
      root.removeEventListener("scroll", handleScroll);
      root.removeEventListener("scrollend", activateMostVisibleReel);
    };
  }, [reels]);

  useEffect(() => {
    const activeReelId = reels[index]?.id;
    videosRef.current.forEach((video, reelId) => {
      const isActive = reelId === activeReelId;
      video.muted = muted || !isActive;
      if (!isActive) video.pause();
    });
  }, [index, muted, reels]);

  useEffect(() => {
    let active = true;
    setPlaybackError("");
    const activeReelId = reels[index]?.id;
    activeReelIdRef.current = activeReelId;
    const activeVideo = activeReelId === undefined ? undefined : videosRef.current.get(activeReelId);
    if (!activeVideo) {
      setPlaybackLoading(false);
      return () => {
        active = false;
      };
    }

    setPlaybackLoading(activeVideo.readyState < HTMLMediaElement.HAVE_FUTURE_DATA);
    if (activeVideo.paused) {
      activeVideo.play().catch((playError: unknown) => {
        if (!active || (playError instanceof DOMException && playError.name === "AbortError")) return;
        setPlaybackLoading(false);
        setPlaybackError(
          playError instanceof DOMException && playError.name === "NotAllowedError"
            ? "Playback needs your permission. Tap Retry or the video controls."
            : "This reel could not start playing.",
        );
      });
    }

    return () => {
      active = false;
    };
  }, [index, reels]);

  useEffect(() => {
    const requestedId = Number(requestedPost);
    if (!Number.isInteger(requestedId) || requestedId <= 0 || !reels.some((reel) => reel.id === requestedId)) return;
    document.getElementById(`reel-${requestedId}`)?.scrollIntoView({ block: "start" });
  }, [reels, requestedPost]);

  function handlePlaybackFailure(playError: unknown) {
    if (playError instanceof DOMException && playError.name === "AbortError") return;
    setPlaybackLoading(false);
    setPlaybackError(
      playError instanceof DOMException && playError.name === "NotAllowedError"
        ? "Playback needs your permission. Tap Retry or the video controls."
        : "This reel could not start playing.",
    );
  }

  function retryPlayback() {
    const activeReelId = reels[index]?.id;
    const video = activeReelId === undefined ? undefined : videosRef.current.get(activeReelId);
    if (!video) return;

    setPlaybackError("");
    setPlaybackLoading(true);
    if (!video.error) {
      video.play().catch(handlePlaybackFailure);
      return;
    }

    const resumeAt = video.currentTime;
    video.addEventListener("loadedmetadata", () => {
      if (activeReelIdRef.current !== activeReelId) return;
      if (resumeAt > 0 && Number.isFinite(video.duration)) {
        video.currentTime = Math.min(resumeAt, Math.max(0, video.duration - 0.25));
      }
      video.play().catch(handlePlaybackFailure);
    }, { once: true });
    video.load();
  }

  useEffect(() => {
    if (!hasMore || loadingMore || reels.length === 0) return;
    if (index < reels.length - 3) return;
    let active = true;
    const lastId = reels[reels.length - 1]?.id;
    if (!lastId) return;
    const requestedUserId = Number(searchParams.get("userId"));
    const authorId = Number.isInteger(requestedUserId) && requestedUserId > 0 ? requestedUserId : undefined;
    setLoadingMore(true);
    socialApi.listPosts("reel", authorId, undefined, lastId, 15)
      .then(({ posts: moreReels, has_more }) => {
        if (!active) return;
        setReels((current) => {
          const existingIds = new Set(current.map((item) => item.id));
          return [...current, ...moreReels.filter((item) => !existingIds.has(item.id))];
        });
        setHasMore(Boolean(has_more));
      })
      .catch(() => {
        // User can scroll again to retry
      })
      .finally(() => {
        if (active) setLoadingMore(false);
      });
    return () => {
      active = false;
    };
  }, [hasMore, index, loadingMore, reels, searchParams]);

  async function handleDoubleTapReel(reel: SocialPost) {
    setHeartBurstId(reel.id);
    window.setTimeout(() => {
      setHeartBurstId((current) => (current === reel.id ? null : current));
    }, 650);
    if (reel.liked_by_me) return;
    try {
      const result = await socialApi.likePost(reel.id);
      setReels((current) =>
        current.map((item) =>
          item.id === reel.id ? { ...item, liked_by_me: result.liked, like_count: result.like_count } : item,
        ),
      );
    } catch {
      // Ignore transient error
    }
  }

  function removeReel(reelId: number) {
    const deletedIndex = reels.findIndex((reel) => reel.id === reelId);
    setReels((current) => current.filter((reel) => reel.id !== reelId));
    setIndex((current) => {
      if (deletedIndex < current) return current - 1;
      if (deletedIndex === current) return Math.max(0, Math.min(current, reels.length - 2));
      return current;
    });
  }

  async function openReelShare(reel: SocialPost) {
    setShareReel(reel);
    setShareUsers([]);
    setShareRecipientId(null);
    setShareLoading(true);
    setShareError("");
    setShareFeedback("");
    try {
      const { users } = await socialApi.listMessageUsers();
      setShareUsers(users);
      setShareRecipientId(users[0]?.id ?? null);
    } catch (requestError) {
      setShareError(requestError instanceof Error ? requestError.message : "Could not load message recipients.");
    } finally {
      setShareLoading(false);
    }
  }

  async function sendReelToMessage() {
    if (!shareReel || shareRecipientId === null || shareSending) return;
    setShareSending(true);
    setShareError("");
    try {
      const reelUrl = `${window.location.origin}/reels?userId=${shareReel.author_id}&post=${shareReel.id}`;
      await socialApi.sendMessage(shareRecipientId, `Check out this reel: ${reelUrl}`);
      setShareReel(null);
      setShareFeedback("Reel shared in messages.");
    } catch (requestError) {
      setShareError(requestError instanceof Error ? requestError.message : "Could not share this reel.");
    } finally {
      setShareSending(false);
    }
  }

  if (loading) return <div className="grid h-[calc(100dvh-68px)] place-items-center text-sm text-muted">Loading reels…</div>;
  if (error) return <div role="alert" className="grid h-[calc(100dvh-68px)] place-items-center p-6 text-center text-sm text-red-500">{error}</div>;
  if (reels.length === 0) {
    return (
      <div className="grid h-[calc(100dvh-68px)] place-items-center p-6 text-center">
        <div><h1 className="text-xl font-bold">No reels yet</h1><p className="mt-2 text-sm text-muted">Share the first video with your community.</p><Link to="/create" className="mt-5 inline-flex rounded-full bg-primary px-5 py-3 text-sm font-bold text-white">Create a reel</Link></div>
      </div>
    );
  }

  return (
    <>
    <div ref={listRef} className="h-[calc(100dvh-68px)] snap-y snap-mandatory overflow-y-auto overscroll-contain bg-[#09090d] md:h-screen" aria-label="Reels feed">
      {reels.map((reel, itemIndex) => (
        <article key={reel.id} id={`reel-${reel.id}`} data-index={itemIndex} className="relative mx-auto h-[calc(100dvh-68px)] min-h-[480px] max-w-[540px] snap-start snap-always overflow-hidden bg-black text-white sm:p-2 md:h-screen md:p-4">
          <div
            onDoubleClick={() => void handleDoubleTapReel(reel)}
            className="absolute inset-0 overflow-hidden bg-black sm:rounded-[26px]"
          >
          {heartBurstId === reel.id && (
            <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
              <Heart size={88} className="animate-ping text-white drop-shadow-[0_6px_24px_rgba(0,0,0,0.65)]" fill="currentColor" />
            </div>
          )}
          {reel.media_url && reel.media_type?.startsWith("video/") ? (
            Math.abs(itemIndex - index) <= 2 ? (
              <video
                ref={(video) => {
                  if (video) videosRef.current.set(reel.id, video);
                  else videosRef.current.delete(reel.id);
                }}
                src={reel.media_url}
                controls
                muted={muted || index !== itemIndex}
                loop
                playsInline
                preload={itemIndex === index || itemIndex === index + 1 ? "auto" : "none"}
                onPlay={(event) => {
                  const currentVideo = event.currentTarget;
                  if (reel.id !== reels[index]?.id) setIndex(itemIndex);
                  videosRef.current.forEach((otherVideo, reelId) => {
                    if (reelId !== reel.id) {
                      otherVideo.pause();
                      otherVideo.muted = true;
                    }
                  });
                  currentVideo.muted = muted;
                  setPlaybackError("");
                }}
                onLoadStart={() => {
                  if (reel.id === reels[index]?.id) setPlaybackLoading(true);
                }}
                onCanPlay={() => {
                  if (reel.id === reels[index]?.id) {
                    setPlaybackLoading(false);
                    setPlaybackError("");
                  }
                }}
                onWaiting={() => {
                  if (reel.id === reels[index]?.id) setPlaybackLoading(true);
                }}
                onPlaying={() => {
                  if (reel.id === reels[index]?.id) {
                    setPlaybackLoading(false);
                    setPlaybackError("");
                  }
                }}
                onError={() => {
                  if (reel.id === reels[index]?.id) {
                    setPlaybackLoading(false);
                    setPlaybackError("This reel could not be loaded.");
                  }
                }}
                className="absolute inset-0 h-full w-full object-contain sm:object-cover"
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center bg-black text-xs text-white/60">Scroll to load reel…</div>
            )
          ) : (
            <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-primary/30 via-black to-secondary/20 p-8 text-center text-sm text-white/80">This reel does not have a playable video.</div>
          )}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/65 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/95 via-black/45 to-transparent" />
          {reel.id === reels[index]?.id && playbackLoading && !playbackError && (
            <div role="status" className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-black/65 px-4 py-2 text-xs text-white backdrop-blur-md">
              <LoaderCircle size={16} className="animate-spin" />
              Loading reel…
            </div>
          )}
          {reel.id === reels[index]?.id && playbackError && (
            <div role="alert" className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3 rounded-2xl bg-black/75 px-5 py-4 text-center text-xs text-white backdrop-blur-md">
              <p>{playbackError}</p>
              <button type="button" onClick={retryPlayback} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-primary px-4 font-bold text-white">
                <RefreshCw size={14} />
                Retry
              </button>
            </div>
          )}

          <header className="absolute left-4 right-4 top-4 z-10 flex items-center gap-2 sm:left-7 sm:right-7 sm:top-7">
            <span className="grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/35 backdrop-blur-md"><Clapperboard size={17} /></span>
            <div className="flex-1">
              <p className="text-sm font-extrabold tracking-wide">Reels</p>
              <p className="text-[10px] text-white/65">Swipe to explore</p>
            </div>
            <button onClick={() => setMuted((value) => !value)} className="grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/35 backdrop-blur-md transition hover:bg-black/60" aria-label={muted ? "Unmute reel" : "Mute reel"}>{muted ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
          </header>

          <div className="absolute bottom-0 left-0 right-0 z-10 p-4 pb-5 sm:p-7">
            {playbackError && <p role="status" className="mb-2 inline-flex rounded-full border border-white/15 bg-black/55 px-3 py-1.5 text-xs text-white/90 backdrop-blur-md">{playbackError}</p>}
            <div className="mb-3 flex items-center gap-3">
              <Link to={`/profile/${encodeURIComponent(reel.author_username)}`} aria-label={`${reel.author_name}'s profile`} className="rounded-full ring-2 ring-white/80 ring-offset-2 ring-offset-black/30">
                <ProfileAvatar name={reel.author_name} avatarUrl={reel.author_avatar_url} size="sm" />
              </Link>
              <div className="min-w-0 flex-1">
                <Link to={`/profile/${encodeURIComponent(reel.author_username)}`} className="block truncate text-sm font-extrabold">{reel.author_name}</Link>
                <p className="truncate text-[11px] text-white/65">@{reel.author_username}</p>
              </div>
              <Link to={`/messages?userId=${reel.author_id}`} className="flex h-9 items-center gap-1.5 rounded-full border border-white/20 bg-black/30 px-3 text-xs font-bold backdrop-blur-md transition hover:bg-white/15" aria-label={`Message ${reel.author_name}`}><MessageCircle size={15} /> Message</Link>
            </div>
            {reel.caption && <p className="mb-3 line-clamp-2 max-w-[92%] text-sm leading-5 text-white/90"><CaptionText text={reel.caption} dark /></p>}
            <div className="rounded-[18px] border border-white/10 bg-black/30 pt-3 backdrop-blur-md">
              <PostActions
                post={reel}
                dark
                onDeleted={() => removeReel(reel.id)}
                onShareToMessages={() => void openReelShare(reel)}
              />
            </div>
          </div>
          </div>
        </article>
      ))}
    </div>
    {shareReel && (
      <div
        className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
        onClick={(event) => {
          if (event.target === event.currentTarget && !shareSending) setShareReel(null);
        }}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-reel-title"
          className="max-h-[80dvh] w-full max-w-sm overflow-hidden rounded-[24px] border border-line/[0.10] bg-surface shadow-2xl"
        >
          <header className="flex h-14 items-center border-b border-line/[0.08] px-4">
            <h2 id="share-reel-title" className="font-extrabold">Share reel</h2>
            <button
              type="button"
              onClick={() => setShareReel(null)}
              disabled={shareSending}
              className="ml-auto grid h-9 w-9 place-items-center rounded-full bg-canvas text-muted disabled:opacity-50"
              aria-label="Close share dialog"
            >
              <X size={17} />
            </button>
          </header>
          <div className="max-h-[calc(80dvh-56px)] overflow-y-auto p-4">
            <p className="mb-3 text-xs leading-5 text-muted">
              Choose someone you follow. They’ll receive a link to @{shareReel.author_username}’s reel.
            </p>
            {shareError && <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-500">{shareError}</p>}
            {shareLoading && <p className="py-6 text-center text-sm text-muted">Loading people…</p>}
            {!shareLoading && shareUsers.length === 0 && !shareError && (
              <p className="rounded-2xl border border-line/[0.08] p-5 text-center text-sm text-muted">Follow someone to start a conversation before sharing a reel.</p>
            )}
            {!shareLoading && shareUsers.map((person) => (
              <button
                type="button"
                key={person.id}
                onClick={() => setShareRecipientId(person.id)}
                aria-pressed={shareRecipientId === person.id}
                className={`mb-1 flex w-full items-center gap-3 rounded-2xl p-3 text-left transition ${shareRecipientId === person.id ? "bg-primary/10 ring-1 ring-primary/25" : "hover:bg-canvas/70"}`}
              >
                <ProfileAvatar name={person.full_name} avatarUrl={person.avatar_url} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{person.full_name}</span>
                  <span className="block truncate text-xs text-muted">@{person.username}</span>
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => void sendReelToMessage()}
              disabled={shareLoading || shareSending || shareRecipientId === null}
              className="mt-4 h-11 w-full rounded-xl bg-primary text-sm font-bold text-white disabled:opacity-50"
            >
              {shareSending ? "Sending…" : "Send reel"}
            </button>
          </div>
        </section>
      </div>
    )}
    {shareFeedback && (
      <div role="status" className="fixed bottom-20 left-1/2 z-[110] flex -translate-x-1/2 items-center gap-3 rounded-full border border-line/[0.10] bg-surface px-4 py-2 text-sm shadow-xl">
        {shareFeedback}
        <button type="button" onClick={() => setShareFeedback("")} aria-label="Dismiss share status" className="grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-elevated"><X size={14} /></button>
      </div>
    )}
    </>
  );
}
