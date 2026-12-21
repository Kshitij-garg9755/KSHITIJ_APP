import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Bookmark,
  Clapperboard,
  Eye,
  Heart,
  Link2,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Music,
  Pause,
  Play,
  RefreshCw,
  Repeat2,
  Send,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { CaptionText } from "@/social/CaptionText";
import { CommentsSheet } from "@/social/CommentsSheet";
import { LikesModal } from "@/social/LikesModal";
import { PostDeleteButton } from "@/social/PostDeleteButton";
import { socialApi, type MessageUser, type SocialPost } from "@/social/api";

function formatCompactCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(count);
}

export function ReelsPage() {
  const [reels, setReels] = useState<SocialPost[]>([]);
  const [index, setIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [pausedByUser, setPausedByUser] = useState(false);
  const [playFlash, setPlayFlash] = useState<"play" | "pause" | null>(null);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const [playbackLoading, setPlaybackLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [heartBurstId, setHeartBurstId] = useState<number | null>(null);
  const [bounceLikeId, setBounceLikeId] = useState<number | null>(null);
  const [commentsReel, setCommentsReel] = useState<SocialPost | null>(null);
  const [likesReelId, setLikesReelId] = useState<number | null>(null);
  const [shareReel, setShareReel] = useState<SocialPost | null>(null);
  const [shareUsers, setShareUsers] = useState<MessageUser[]>([]);
  const [shareRecipientId, setShareRecipientId] = useState<number | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareSending, setShareSending] = useState(false);
  const [shareError, setShareError] = useState("");
  const [toast, setToast] = useState("");
  const [searchParams] = useSearchParams();
  const requestedPost = searchParams.get("post");
  const listRef = useRef<HTMLDivElement>(null);
  const videosRef = useRef(new Map<number, HTMLVideoElement>());
  const activeReelIdRef = useRef<number | undefined>(undefined);
  const tapTimerRef = useRef<number | undefined>(undefined);
  const viewedIdsRef = useRef(new Set<number>());

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? "" : current));
    }, 2200);
  }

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
      if (activeIndex >= 0) {
        setIndex((current) => {
          if (current !== activeIndex) {
            setPausedByUser(false);
            setProgress(0);
          }
          return activeIndex;
        });
      }
    };
    const handleScroll = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(activateMostVisibleReel, 100);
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

    if (pausedByUser) {
      activeVideo.pause();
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
            ? "Tap to play this reel."
            : "This reel could not start playing.",
        );
      });
    }

    return () => {
      active = false;
    };
  }, [index, pausedByUser, reels]);

  // Record a unique view after watching the active reel for 1.5s
  useEffect(() => {
    const activeReel = reels[index];
    if (!activeReel || pausedByUser || viewedIdsRef.current.has(activeReel.id)) return;
    const timer = window.setTimeout(() => {
      viewedIdsRef.current.add(activeReel.id);
      socialApi.recordPostView(activeReel.id)
        .then(({ view_count }) => {
          setReels((current) =>
            current.map((item) => (item.id === activeReel.id ? { ...item, view_count } : item)),
          );
        })
        .catch(() => {
          viewedIdsRef.current.delete(activeReel.id);
        });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [index, pausedByUser, reels]);

  // Keyboard shortcuts for desktop users
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || commentsReel || shareReel || likesReelId)) {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "j") {
        event.preventDefault();
        const nextReel = reels[Math.min(index + 1, reels.length - 1)];
        if (nextReel) document.getElementById(`reel-${nextReel.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (event.key === "ArrowUp" || event.key === "k") {
        event.preventDefault();
        const prevReel = reels[Math.max(index - 1, 0)];
        if (prevReel) document.getElementById(`reel-${prevReel.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (event.key === " ") {
        event.preventDefault();
        togglePlayPause();
      } else if (event.key === "m" || event.key === "M") {
        setMuted((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  useEffect(() => {
    const requestedId = Number(requestedPost);
    if (!Number.isInteger(requestedId) || requestedId <= 0 || !reels.some((reel) => reel.id === requestedId)) return;
    document.getElementById(`reel-${requestedId}`)?.scrollIntoView({ block: "start" });
  }, [reels, requestedPost]);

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

  function flashPlayState(state: "play" | "pause") {
    setPlayFlash(state);
    window.setTimeout(() => {
      setPlayFlash((current) => (current === state ? null : current));
    }, 520);
  }

  function togglePlayPause() {
    const activeReelId = reels[index]?.id;
    const video = activeReelId === undefined ? undefined : videosRef.current.get(activeReelId);
    if (!video) return;
    if (video.paused) {
      setPausedByUser(false);
      setPlaybackError("");
      flashPlayState("play");
      video.play().catch(handlePlaybackFailure);
    } else {
      setPausedByUser(true);
      flashPlayState("pause");
      video.pause();
    }
  }

  function handleVideoTap(reel: SocialPost) {
    if (tapTimerRef.current) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = undefined;
      void handleDoubleTapLike(reel);
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = undefined;
      togglePlayPause();
    }, 220);
  }

  async function handleDoubleTapLike(reel: SocialPost) {
    setHeartBurstId(reel.id);
    setBounceLikeId(reel.id);
    window.setTimeout(() => {
      setHeartBurstId((current) => (current === reel.id ? null : current));
    }, 750);
    window.setTimeout(() => {
      setBounceLikeId((current) => (current === reel.id ? null : current));
    }, 340);
    if (reel.liked_by_me) return;
    setReels((current) =>
      current.map((item) =>
        item.id === reel.id ? { ...item, liked_by_me: true, like_count: item.like_count + 1 } : item,
      ),
    );
    try {
      const result = await socialApi.likePost(reel.id);
      setReels((current) =>
        current.map((item) =>
          item.id === reel.id ? { ...item, liked_by_me: result.liked, like_count: result.like_count } : item,
        ),
      );
    } catch {
      setReels((current) =>
        current.map((item) =>
          item.id === reel.id ? { ...item, liked_by_me: false, like_count: Math.max(0, item.like_count - 1) } : item,
        ),
      );
    }
  }

  async function toggleLike(reel: SocialPost) {
    const nextLiked = !reel.liked_by_me;
    const prevCount = reel.like_count;
    setBounceLikeId(reel.id);
    window.setTimeout(() => {
      setBounceLikeId((current) => (current === reel.id ? null : current));
    }, 340);
    setReels((current) =>
      current.map((item) =>
        item.id === reel.id
          ? { ...item, liked_by_me: nextLiked, like_count: Math.max(0, prevCount + (nextLiked ? 1 : -1)) }
          : item,
      ),
    );
    try {
      const result = nextLiked
        ? await socialApi.likePost(reel.id)
        : await socialApi.unlikePost(reel.id);
      setReels((current) =>
        current.map((item) =>
          item.id === reel.id ? { ...item, liked_by_me: result.liked, like_count: result.like_count } : item,
        ),
      );
    } catch {
      setReels((current) =>
        current.map((item) =>
          item.id === reel.id ? { ...item, liked_by_me: !nextLiked, like_count: prevCount } : item,
        ),
      );
      showToast("Could not update like");
    }
  }

  async function toggleSave(reel: SocialPost) {
    const nextSaved = !reel.saved_by_me;
    setReels((current) =>
      current.map((item) => (item.id === reel.id ? { ...item, saved_by_me: nextSaved } : item)),
    );
    showToast(nextSaved ? "Saved to your collection" : "Removed from saved");
    try {
      const result = nextSaved
        ? await socialApi.savePost(reel.id)
        : await socialApi.unsavePost(reel.id);
      setReels((current) =>
        current.map((item) => (item.id === reel.id ? { ...item, saved_by_me: result.saved } : item)),
      );
    } catch {
      setReels((current) =>
        current.map((item) => (item.id === reel.id ? { ...item, saved_by_me: !nextSaved } : item)),
      );
      showToast("Could not update saved state");
    }
  }

  async function toggleRepost(reel: SocialPost) {
    const next = !reel.reposted_by_me;
    const prevCount = reel.repost_count ?? 0;
    setReels((current) =>
      current.map((item) =>
        item.id === reel.id
          ? { ...item, reposted_by_me: next, repost_count: Math.max(0, prevCount + (next ? 1 : -1)) }
          : item,
      ),
    );
    showToast(next ? "Reposted to your profile" : "Repost removed");
    try {
      const result = next
        ? await socialApi.repostPost(reel.id)
        : await socialApi.unrepostPost(reel.id);
      setReels((current) =>
        current.map((item) =>
          item.id === reel.id ? { ...item, reposted_by_me: result.reposted, repost_count: result.repost_count } : item,
        ),
      );
    } catch {
      setReels((current) =>
        current.map((item) =>
          item.id === reel.id ? { ...item, reposted_by_me: !next, repost_count: prevCount } : item,
        ),
      );
    }
  }

  async function copyReelLink(reel: SocialPost) {
    const url = `${window.location.origin}/reels?userId=${reel.author_id}&post=${reel.id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "KSHITIJ Reel", text: reel.caption, url });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        showToast("Reel link copied!");
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      showToast("Could not copy link");
    }
  }

  function handlePlaybackFailure(playError: unknown) {
    if (playError instanceof DOMException && playError.name === "AbortError") return;
    setPlaybackLoading(false);
    setPlaybackError(
      playError instanceof DOMException && playError.name === "NotAllowedError"
        ? "Tap to play this reel."
        : "This reel could not start playing.",
    );
  }

  function retryPlayback() {
    const activeReelId = reels[index]?.id;
    const video = activeReelId === undefined ? undefined : videosRef.current.get(activeReelId);
    if (!video) return;
    setPausedByUser(false);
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
      showToast("Reel sent in messages!");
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
        <div>
          <h1 className="text-xl font-bold">No reels yet</h1>
          <p className="mt-2 text-sm text-muted">Share the first video with your community.</p>
          <Link to="/create" className="mt-5 inline-flex rounded-full bg-primary px-5 py-3 text-sm font-bold text-white">Create a reel</Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <div ref={listRef} className="h-[calc(100dvh-68px)] snap-y snap-mandatory overflow-y-auto overscroll-contain bg-[#09090d] md:h-screen" aria-label="Reels feed">
        {reels.map((reel, itemIndex) => {
          const isActive = reel.id === reels[index]?.id;
          return (
            <article key={reel.id} id={`reel-${reel.id}`} data-index={itemIndex} className="relative mx-auto h-[calc(100dvh-68px)] min-h-[480px] max-w-[460px] snap-start snap-always overflow-hidden bg-black text-white sm:p-2 md:h-screen md:p-4">
              <div className="relative h-full w-full overflow-hidden bg-black sm:rounded-[28px] sm:shadow-2xl">
                {reel.media_url && reel.media_type?.startsWith("video/") ? (
                  Math.abs(itemIndex - index) <= 2 ? (
                    <video
                      ref={(video) => {
                        if (video) videosRef.current.set(reel.id, video);
                        else videosRef.current.delete(reel.id);
                      }}
                      src={reel.media_url}
                      muted={muted || index !== itemIndex}
                      loop
                      playsInline
                      preload={itemIndex === index || itemIndex === index + 1 ? "auto" : "none"}
                      onClick={() => handleVideoTap(reel)}
                      onTimeUpdate={(event) => {
                        if (!isActive) return;
                        const video = event.currentTarget;
                        if (Number.isFinite(video.duration) && video.duration > 0) {
                          setProgress((video.currentTime / video.duration) * 100);
                        }
                      }}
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
                        if (isActive) setPlaybackLoading(true);
                      }}
                      onCanPlay={() => {
                        if (isActive) {
                          setPlaybackLoading(false);
                          setPlaybackError("");
                        }
                      }}
                      onWaiting={() => {
                        if (isActive) setPlaybackLoading(true);
                      }}
                      onPlaying={() => {
                        if (isActive) {
                          setPlaybackLoading(false);
                          setPlaybackError("");
                        }
                      }}
                      onError={() => {
                        if (isActive) {
                          setPlaybackLoading(false);
                          setPlaybackError("This reel could not be loaded.");
                        }
                      }}
                      className="absolute inset-0 h-full w-full cursor-pointer object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0 grid place-items-center bg-black text-xs text-white/50">Scroll to load…</div>
                  )
                ) : (
                  <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-primary/30 via-black to-secondary/20 p-8 text-center text-sm text-white/80">
                    This reel does not have a playable video.
                  </div>
                )}

                {/* Subtle top & bottom gradients for readability */}
                <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/60 to-transparent" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[48%] bg-gradient-to-t from-black/90 via-black/35 to-transparent" />

                {/* Heart pop burst on double tap */}
                {heartBurstId === reel.id && (
                  <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
                    <Heart size={108} className="animate-heart-pop text-rose-500 drop-shadow-[0_10px_30px_rgba(0,0,0,0.65)]" fill="currentColor" />
                  </div>
                )}

                {/* Play/Pause tap flash */}
                {isActive && playFlash && (
                  <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
                    <span className="animate-play-flash grid h-20 w-20 place-items-center rounded-full bg-black/50 backdrop-blur-md">
                      {playFlash === "play" ? <Play size={34} fill="white" className="ml-1" /> : <Pause size={34} fill="white" />}
                    </span>
                  </div>
                )}

                {isActive && playbackLoading && !playbackError && !pausedByUser && (
                  <div role="status" className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-xs text-white backdrop-blur-md">
                    <LoaderCircle size={16} className="animate-spin" />
                    Buffering…
                  </div>
                )}

                {isActive && playbackError && (
                  <div role="alert" className="absolute left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3 rounded-2xl bg-black/80 px-5 py-4 text-center text-xs text-white backdrop-blur-md">
                    <p>{playbackError}</p>
                    <button type="button" onClick={retryPlayback} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-primary px-4 font-bold text-white">
                      <RefreshCw size={14} />
                      Retry
                    </button>
                  </div>
                )}

                {/* Top bar */}
                <header className="absolute left-4 right-4 top-4 z-10 flex items-center gap-2.5">
                  <span className="grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/35 backdrop-blur-md">
                    <Clapperboard size={17} />
                  </span>
                  <div className="flex-1">
                    <p className="text-sm font-extrabold tracking-wide drop-shadow">Reels</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMuted((value) => !value)}
                    className="grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/35 backdrop-blur-md transition hover:bg-black/60"
                    aria-label={muted ? "Unmute reel" : "Mute reel"}
                  >
                    {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                  </button>
                </header>

                {/* Right-side Instagram-style vertical action rail */}
                <aside className="absolute bottom-20 right-3 z-20 flex flex-col items-center gap-4" aria-label="Reel actions">
                  <div className="flex flex-col items-center">
                    <button
                      type="button"
                      onClick={() => void toggleLike(reel)}
                      aria-label={reel.liked_by_me ? "Unlike reel" : "Like reel"}
                      className={`grid h-11 w-11 place-items-center rounded-full bg-black/35 backdrop-blur-md transition active:scale-90 ${reel.liked_by_me ? "text-rose-500" : "text-white"} ${bounceLikeId === reel.id ? "animate-like-bounce" : ""}`}
                    >
                      <Heart size={25} fill={reel.liked_by_me ? "currentColor" : "none"} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLikesReelId(reel.id)}
                      className="mt-0.5 text-[11px] font-bold drop-shadow hover:underline"
                    >
                      {formatCompactCount(reel.like_count)}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setCommentsReel(reel)}
                    aria-label="Open comments"
                    className="flex flex-col items-center"
                  >
                    <span className="grid h-11 w-11 place-items-center rounded-full bg-black/35 text-white backdrop-blur-md transition active:scale-90">
                      <MessageCircle size={24} />
                    </span>
                    <span className="mt-0.5 text-[11px] font-bold drop-shadow">{formatCompactCount(reel.comment_count)}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleRepost(reel)}
                    aria-label={reel.reposted_by_me ? "Undo repost" : "Repost reel"}
                    aria-pressed={Boolean(reel.reposted_by_me)}
                    className="flex flex-col items-center"
                  >
                    <span className={`grid h-11 w-11 place-items-center rounded-full bg-black/35 backdrop-blur-md transition active:scale-90 ${reel.reposted_by_me ? "text-emerald-400" : "text-white"}`}>
                      <Repeat2 size={22} />
                    </span>
                    {(reel.repost_count ?? 0) > 0 && (
                      <span className="mt-0.5 text-[11px] font-bold drop-shadow">{formatCompactCount(reel.repost_count ?? 0)}</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void openReelShare(reel)}
                    aria-label="Share reel in messages"
                    className="flex flex-col items-center"
                  >
                    <span className="grid h-11 w-11 place-items-center rounded-full bg-black/35 text-white backdrop-blur-md transition active:scale-90">
                      <Send size={22} />
                    </span>
                    <span className="mt-0.5 text-[10px] font-semibold drop-shadow">Share</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleSave(reel)}
                    aria-label={reel.saved_by_me ? "Remove from saved" : "Save reel"}
                    aria-pressed={Boolean(reel.saved_by_me)}
                    className={`grid h-11 w-11 place-items-center rounded-full bg-black/35 backdrop-blur-md transition active:scale-90 ${reel.saved_by_me ? "text-primary" : "text-white"}`}
                  >
                    <Bookmark size={22} fill={reel.saved_by_me ? "currentColor" : "none"} />
                  </button>

                  <button
                    type="button"
                    onClick={() => void copyReelLink(reel)}
                    aria-label="Copy reel link"
                    className="grid h-10 w-10 place-items-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition active:scale-90"
                  >
                    <Link2 size={18} />
                  </button>

                  <PostDeleteButton
                    post={reel}
                    dark
                    onDeleted={() => removeReel(reel.id)}
                    className="grid h-10 w-10 place-items-center rounded-full bg-black/35 text-white/85 backdrop-blur-md transition hover:bg-red-500/80"
                  />
                </aside>

                {/* Bottom-left creator info & caption */}
                <div className="absolute bottom-5 left-4 right-16 z-10">
                  <div className="mb-2.5 flex items-center gap-2.5">
                    <Link to={`/profile/${encodeURIComponent(reel.author_username)}`} aria-label={`${reel.author_name}'s profile`} className="rounded-full ring-2 ring-white/80">
                      <ProfileAvatar name={reel.author_name} avatarUrl={reel.author_avatar_url} size="sm" />
                    </Link>
                    <div className="min-w-0">
                      <Link to={`/profile/${encodeURIComponent(reel.author_username)}`} className="block truncate text-sm font-extrabold drop-shadow hover:underline">
                        {reel.author_name}
                      </Link>
                      <p className="flex items-center gap-2 truncate text-[11px] text-white/75 drop-shadow">
                        <span>@{reel.author_username}</span>
                        {typeof reel.view_count === "number" && (
                          <span className="inline-flex items-center gap-1">
                            · <Eye size={11} /> {formatCompactCount(reel.view_count)}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  {reel.caption && (
                    <p className="line-clamp-3 text-[13px] leading-5 text-white/95 drop-shadow">
                      <CaptionText text={reel.caption} dark />
                    </p>
                  )}
                  {(reel.music_title || reel.location) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {reel.music_title && (
                        <span className="inline-flex max-w-[200px] items-center gap-1 truncate rounded-full bg-black/45 px-2.5 py-0.5 text-[10px] font-bold text-white/90 backdrop-blur-md">
                          <Music size={10} className="shrink-0 text-fuchsia-300" />
                          <span className="truncate">{reel.music_title}</span>
                        </span>
                      )}
                      {reel.location && (
                        <span className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-full bg-black/45 px-2.5 py-0.5 text-[10px] font-bold text-white/90 backdrop-blur-md">
                          <MapPin size={10} className="shrink-0 text-sky-300" />
                          <span className="truncate">{reel.location}</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Live bottom progress bar */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] bg-white/20">
                  <div
                    className="h-full bg-gradient-to-r from-primary via-fuchsia-400 to-rose-400 transition-[width] duration-150 ease-linear"
                    style={{ width: isActive ? `${progress}%` : "0%" }}
                  />
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {commentsReel && (
        <CommentsSheet
          post={commentsReel}
          onClose={() => setCommentsReel(null)}
          onCountChange={(count) => {
            setReels((current) =>
              current.map((item) => (item.id === commentsReel.id ? { ...item, comment_count: count } : item)),
            );
          }}
        />
      )}

      {likesReelId !== null && (
        <LikesModal postId={likesReelId} onClose={() => setLikesReelId(null)} />
      )}

      {shareReel && (
        <div
          className="fixed inset-0 z-[130] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget && !shareSending) setShareReel(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-reel-title"
            className="animate-sheet-up max-h-[80dvh] w-full max-w-sm overflow-hidden rounded-[24px] border border-line/[0.10] bg-surface shadow-2xl"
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

      {toast && (
        <div role="status" className="animate-toast-in fixed bottom-20 left-1/2 z-[140] rounded-full border border-white/15 bg-black/85 px-4 py-2 text-xs font-bold text-white shadow-xl backdrop-blur-md">
          {toast}
        </div>
      )}
    </>
  );
}
