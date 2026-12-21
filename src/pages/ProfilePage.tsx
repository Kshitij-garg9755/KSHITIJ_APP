import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Archive, ArchiveRestore, BadgeCheck, Bookmark, Camera, Clapperboard, Grid2X2, Link as LinkIcon, LockKeyhole, MessageCircle, Pencil, Pin, Repeat2, Settings, Star, Users, X } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { useAuth } from "@/auth/useAuth";
import { socialApi, type SocialPost, type SocialProfile, type SocialUser } from "@/social/api";
import { seekVideoPreviewFrame } from "@/social/seekVideoPreviewFrame";
import { PostDeleteButton } from "@/social/PostDeleteButton";

type ConnectionType = "followers" | "following";

export function ProfilePage() {
  const { username: routeUsername } = useParams();
  const { user, setAuthenticatedUser } = useAuth();
  const navigate = useNavigate();
  const avatarInput = useRef<HTMLInputElement>(null);
  const username = routeUsername || user?.username || "";
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [savedPosts, setSavedPosts] = useState<SocialPost[]>([]);
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [repostedPosts, setRepostedPosts] = useState<SocialPost[]>([]);
  const [repostedLoaded, setRepostedLoaded] = useState(false);
  const [archivedPosts, setArchivedPosts] = useState<SocialPost[]>([]);
  const [archivedLoaded, setArchivedLoaded] = useState(false);
  const [contentTab, setContentTab] = useState<"posts" | "reels" | "reposts" | "saved" | "archived">("posts");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editedUsername, setEditedUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [bio, setBio] = useState("");
  const [website, setWebsite] = useState("");
  const [connectionType, setConnectionType] = useState<ConnectionType | null>(null);
  const [connections, setConnections] = useState<SocialUser[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [connectionsError, setConnectionsError] = useState("");
  const [followBusy, setFollowBusy] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);

  useEffect(() => {
    if (!username) return;
    let active = true;
    setLoading(true);
    setError("");
    socialApi.getProfile(username)
      .then(async ({ profile: loadedProfile }) => {
        const { posts: profilePosts } = await socialApi.listPosts(undefined, loadedProfile.id);
        if (!active) return;
        setProfile(loadedProfile);
        setPosts(profilePosts);
        if (loadedProfile.id !== user?.id) {
          socialApi.listFavorites()
            .then(({ users: favs }) => {
              if (active) setIsFavorite(favs.some((u) => u.id === loadedProfile.id));
            })
            .catch(() => undefined);
        } else {
          setIsFavorite(false);
        }
        setSavedPosts([]);
        setSavedLoaded(false);
        setRepostedPosts([]);
        setRepostedLoaded(false);
        setArchivedPosts([]);
        setArchivedLoaded(false);
        setEditedUsername(loadedProfile.username);
        setFullName(loadedProfile.full_name);
        setBio(loadedProfile.bio || "");
        setWebsite(loadedProfile.website || "");
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load this profile.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username]);

  useEffect(() => {
    if (!connectionType || !username) return;
    let active = true;
    setConnectionsLoading(true);
    setConnectionsError("");
    socialApi.listConnections(username, connectionType)
      .then(({ users }) => {
        if (active) setConnections(users);
      })
      .catch((requestError: unknown) => {
        if (active) setConnectionsError(requestError instanceof Error ? requestError.message : "Could not load this list.");
      })
      .finally(() => {
        if (active) setConnectionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [connectionType, username]);

  useEffect(() => {
    if (!avatarOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAvatarOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [avatarOpen]);

  const isOwnProfile = profile?.id === user?.id;
  const visiblePosts =
    contentTab === "saved"
      ? savedPosts
      : contentTab === "reposts"
        ? repostedPosts
        : contentTab === "archived"
          ? archivedPosts
          : posts.filter((post) => post.kind === (contentTab === "posts" ? "post" : "reel"));

  function openSavedTab() {
    setContentTab("saved");
    if (savedLoaded) return;
    socialApi.listSavedPosts()
      .then(({ posts: loadedSaved }) => {
        setSavedPosts(loadedSaved);
        setSavedLoaded(true);
      })
      .catch(() => undefined);
  }

  function openRepostsTab() {
    setContentTab("reposts");
    if (repostedLoaded || !profile) return;
    socialApi.listRepostedPosts(profile.id)
      .then(({ posts: loaded }) => {
        setRepostedPosts(loaded);
        setRepostedLoaded(true);
      })
      .catch(() => undefined);
  }

  function openArchivedTab() {
    setContentTab("archived");
    if (archivedLoaded) return;
    socialApi.listArchivedPosts()
      .then(({ posts: loaded }) => {
        setArchivedPosts(loaded);
        setArchivedLoaded(true);
      })
      .catch(() => undefined);
  }

  async function restoreArchivedPost(post: SocialPost) {
    try {
      await socialApi.unarchivePost(post.id);
      setArchivedPosts((current) => current.filter((item) => item.id !== post.id));
      setPosts((current) => [{ ...post, archived: false }, ...current]);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not restore post.");
    }
  }

  function removeProfilePost(postId: number) {
    setPosts((current) => current.filter((post) => post.id !== postId));
    setSavedPosts((current) => current.filter((post) => post.id !== postId));
    setRepostedPosts((current) => current.filter((post) => post.id !== postId));
    setArchivedPosts((current) => current.filter((post) => post.id !== postId));
    setProfile((current) => current ? { ...current, post_count: Math.max(0, current.post_count - 1) } : current);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const { profile: updated } = await socialApi.updateProfile({
        username: editedUsername.trim(),
        full_name: fullName.trim(),
        bio: bio.trim(),
        website: website.trim(),
      });
      setProfile(updated);
      if (user) setAuthenticatedUser({ ...user, username: updated.username, full_name: updated.full_name });
      setEditOpen(false);
      if (updated.username !== username) {
        navigate(`/profile/${encodeURIComponent(updated.username)}`, { replace: true });
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not save your profile.");
    } finally {
      setSaving(false);
    }
  }

  async function uploadAvatar(file?: File) {
    if (!file) return;
    setSaving(true);
    setError("");
    try {
      await socialApi.uploadAvatar(file);
      const { profile: refreshed } = await socialApi.getProfile(username);
      setProfile(refreshed);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update your photo.");
    } finally {
      setSaving(false);
      if (avatarInput.current) avatarInput.current.value = "";
    }
  }

  async function toggleFollow() {
    if (!profile || followBusy) return;
    setFollowBusy(true);
    setError("");
    const wasFollowing = profile.is_following;
    try {
      const result = profile.is_following || profile.follow_requested
        ? await socialApi.unfollowUser(profile.id)
        : await socialApi.followUser(profile.id);
      setProfile((current) => current ? {
        ...current,
        is_following: result.following,
        follow_requested: result.requested,
        follower_count: Math.max(
          0,
          current.follower_count + (result.following ? 1 : wasFollowing ? -1 : 0),
        ),
      } : current);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update follow status.");
    } finally {
      setFollowBusy(false);
    }
  }

  async function toggleFavorite() {
    if (!profile) return;
    const next = !isFavorite;
    setIsFavorite(next);
    try {
      const res = next
        ? await socialApi.addFavorite(profile.id)
        : await socialApi.removeFavorite(profile.id);
      setIsFavorite(res.favorite);
    } catch {
      setIsFavorite(!next);
    }
  }

  if (loading) return <div className="grid min-h-[50vh] place-items-center text-sm text-muted">Loading profile…</div>;
  if (error && !profile) return <div role="alert" className="mx-auto max-w-xl p-8 text-center text-sm text-red-500">{error}</div>;
  if (!profile) return null;

  return (
    <div className="mx-auto max-w-[960px] px-3 pb-24 pt-4 sm:px-4 md:py-8">
      {error && <p role="alert" className="mb-4 rounded-2xl bg-red-500/10 p-4 text-sm text-red-500">{error}</p>}
      <section className="relative overflow-hidden rounded-[30px] border border-primary/15 bg-gradient-to-br from-surface via-surface to-primary/[0.10] shadow-[0_18px_50px_rgba(70,48,150,0.12)]">
        <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 h-48 w-48 rounded-full bg-primary/[0.12] blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 left-1/3 h-40 w-40 rounded-full bg-secondary/[0.07] blur-3xl" />
        <header className="relative flex items-center gap-3 px-4 pb-1 pt-4 sm:px-7 sm:pt-6">
          <div className="min-w-0 flex-1">
            <p className="mb-1 flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.2em] text-primary sm:text-[10px]"><span className="h-1.5 w-1.5 rounded-full bg-secondary shadow-[0_0_10px_rgba(155,133,255,0.8)]" />KSHITIJ PROFILE</p>
            <h1 className="flex items-center gap-1.5 truncate text-lg font-extrabold tracking-tight sm:text-xl">
              <span className="truncate">@{profile.username}</span>
              {profile.is_verified && <BadgeCheck size={18} className="shrink-0 text-sky-500" aria-label="Verified account" />}
            </h1>
          </div>
          {isOwnProfile && <Link to="/settings" className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-canvas/65 text-secondary transition hover:border-primary/40 hover:bg-primary/10 hover:text-ink" aria-label="Settings"><Settings size={18} /></Link>}
        </header>

        <div className="relative flex items-center gap-3 px-4 py-4 sm:gap-8 sm:px-7 sm:py-6">
          <div className="relative shrink-0">
            <button type="button" onClick={() => setAvatarOpen(true)} disabled={!profile.avatar_url} aria-label={`View ${profile.full_name}'s profile photo`} className="block rounded-full focus-ring disabled:cursor-default">
              <ProfileAvatar
                name={profile.full_name}
                avatarUrl={profile.avatar_url}
                size="xl"
                ring
                className="h-[76px] w-[76px] text-2xl shadow-[0_8px_24px_rgba(118,87,245,0.25)] sm:h-28 sm:w-28 sm:text-4xl"
              />
            </button>
            {isOwnProfile && (
              <>
                <button onClick={() => avatarInput.current?.click()} disabled={saving} className="absolute -bottom-1 -right-1 grid h-8 w-8 place-items-center rounded-2xl border-[3px] border-surface bg-gradient-to-br from-primary to-secondary text-white shadow-lg transition hover:brightness-110 disabled:opacity-60 sm:h-9 sm:w-9" aria-label="Change profile photo"><Camera size={14} className="sm:hidden" /><Camera size={17} className="hidden sm:block" /></button>
                <input ref={avatarInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void uploadAvatar(event.target.files?.[0])} />
              </>
            )}
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-3 items-stretch gap-1.5 sm:max-w-[460px] sm:gap-2">
            <Stat value={profile.post_count} label="Posts" />
            <ConnectionStat count={profile.follower_count} label="Followers" onClick={() => setConnectionType("followers")} />
            <ConnectionStat count={profile.following_count} label="Following" onClick={() => setConnectionType("following")} />
          </div>
        </div>

        <div className="relative px-4 pb-5 sm:px-7 sm:pb-7">
          <h2 className="text-lg font-extrabold tracking-tight sm:text-xl">{profile.full_name}</h2>
          {profile.bio && <p className="mt-1.5 max-w-2xl whitespace-pre-wrap text-sm leading-6 text-muted sm:text-[15px]">{profile.bio}</p>}
          {profile.website && <a href={normalizeWebsite(profile.website)} target="_blank" rel="noreferrer" className="mt-2 inline-flex max-w-full items-center gap-1.5 truncate text-sm font-bold text-primary hover:underline"><LinkIcon size={14} className="shrink-0" />{profile.website}</a>}
          <div className="mt-4 flex gap-2">
            {isOwnProfile ? (
              <button onClick={() => setEditOpen(true)} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-primary to-secondary text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(118,87,245,0.22)] transition hover:brightness-110"><Pencil size={15} />Edit profile</button>
            ) : (
              <>
                <button onClick={() => void toggleFollow()} disabled={followBusy} aria-pressed={profile.is_following || profile.follow_requested} className={`h-11 flex-1 rounded-2xl text-sm font-extrabold transition disabled:opacity-60 ${profile.is_following || profile.follow_requested ? "border border-primary/25 bg-primary/10 text-secondary hover:bg-primary/15" : "bg-gradient-to-r from-primary to-secondary text-white shadow-[0_8px_24px_rgba(118,87,245,0.2)] hover:brightness-110"}`}>{followBusy ? "Please wait…" : profile.is_following ? "Following" : profile.follow_requested ? "Requested" : "Follow"}</button>
                {profile.is_following && <Link to={`/messages?userId=${profile.id}`} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-line/[0.10] bg-canvas/60 text-sm font-bold transition hover:border-primary/30 hover:bg-primary/[0.08]"><MessageCircle size={16} /> Message</Link>}
                <button
                  type="button"
                  onClick={() => void toggleFavorite()}
                  aria-pressed={isFavorite}
                  aria-label={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
                  title={isFavorite ? "In Favorites feed" : "Add to Favorites feed"}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl border transition ${isFavorite ? "border-amber-400/60 bg-amber-500/15 text-amber-400" : "border-line/[0.10] bg-canvas/60 text-muted hover:text-amber-400"}`}
                >
                  <Star size={18} fill={isFavorite ? "currentColor" : "none"} />
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {profile.is_private && !profile.can_view_content && !isOwnProfile ? (
        <section className="mx-auto mt-5 max-w-xl rounded-[24px] border border-line/[0.10] bg-surface px-5 py-10 text-center shadow-[var(--surface-shadow)]">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-primary/10 text-secondary"><LockKeyhole size={24} /></span>
          <h2 className="mt-4 text-lg font-extrabold">This account is private</h2>
          <p className="mt-2 text-sm leading-6 text-muted">Follow this account to see its posts, reels and stories after your request is approved.</p>
        </section>
      ) : (
      <>
      <nav className="no-scrollbar mx-auto mt-5 flex max-w-2xl gap-1.5 overflow-x-auto rounded-2xl border border-line/[0.08] bg-surface/75 p-1.5" aria-label="Profile posts">
        <button type="button" aria-pressed={contentTab === "posts"} onClick={() => setContentTab("posts")} className={`flex h-11 shrink-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold uppercase tracking-wider transition ${contentTab === "posts" ? "bg-primary/15 text-secondary shadow-inner shadow-primary/10" : "text-muted hover:bg-canvas/50 hover:text-ink"}`}><Grid2X2 size={15} /> Posts <span className="text-[10px] opacity-70">{posts.filter((post) => post.kind === "post").length}</span></button>
        <button type="button" aria-pressed={contentTab === "reels"} onClick={() => setContentTab("reels")} className={`flex h-11 shrink-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold uppercase tracking-wider transition ${contentTab === "reels" ? "bg-primary/15 text-secondary shadow-inner shadow-primary/10" : "text-muted hover:bg-canvas/50 hover:text-ink"}`}><Clapperboard size={15} /> Reels <span className="text-[10px] opacity-70">{posts.filter((post) => post.kind === "reel").length}</span></button>
        <button type="button" aria-pressed={contentTab === "reposts"} onClick={openRepostsTab} className={`flex h-11 shrink-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold uppercase tracking-wider transition ${contentTab === "reposts" ? "bg-primary/15 text-secondary shadow-inner shadow-primary/10" : "text-muted hover:bg-canvas/50 hover:text-ink"}`}><Repeat2 size={15} /> Reposts</button>
        {isOwnProfile && (
          <>
            <button type="button" aria-pressed={contentTab === "saved"} onClick={openSavedTab} className={`flex h-11 shrink-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold uppercase tracking-wider transition ${contentTab === "saved" ? "bg-primary/15 text-secondary shadow-inner shadow-primary/10" : "text-muted hover:bg-canvas/50 hover:text-ink"}`}><Bookmark size={15} /> Saved</button>
            <button type="button" aria-pressed={contentTab === "archived"} onClick={openArchivedTab} className={`flex h-11 shrink-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold uppercase tracking-wider transition ${contentTab === "archived" ? "bg-primary/15 text-secondary shadow-inner shadow-primary/10" : "text-muted hover:bg-canvas/50 hover:text-ink"}`}><Archive size={15} /> Archive</button>
          </>
        )}
      </nav>
      {visiblePosts.length ? (
        <div className="grid grid-cols-3 gap-2 pt-3 sm:gap-3">
          {visiblePosts.map((post) => (
            <div key={post.id} className={`group relative overflow-hidden rounded-2xl border border-line/[0.08] bg-elevated shadow-[0_8px_24px_rgba(0,0,0,0.15)] sm:rounded-[20px] ${post.kind === "reel" ? "aspect-[9/16]" : "aspect-[4/5]"}`}>
              <Link to={post.kind === "reel" ? `/reels?userId=${profile.id}&post=${post.id}` : `/?post=${post.id}`} aria-label={`Open ${post.kind}: ${post.caption || "no caption"}`} className="absolute inset-0 transition-transform duration-200 group-hover:scale-[1.02]">
                {post.media_type?.startsWith("video/") && post.media_url ? (
                  <video
                    src={post.media_url}
                    muted
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(event) => seekVideoPreviewFrame(event.currentTarget)}
                    className="h-full w-full object-cover"
                  />
                ) : post.media_url ? (
                  <img src={post.media_url} alt={post.caption || "Post"} loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full place-items-center p-3 text-center text-xs">{post.caption}</span>
                )}
                <span className="absolute right-2 top-2 flex items-center gap-1" aria-hidden="true">
                  {post.pinned && (
                    <span className="grid h-7 w-7 place-items-center rounded-lg border border-white/15 bg-primary/85 text-white shadow-lg backdrop-blur-md">
                      <Pin size={13} />
                    </span>
                  )}
                  <span className="grid h-7 w-7 place-items-center rounded-lg border border-white/15 bg-black/45 text-white shadow-lg backdrop-blur-md">
                    {post.kind === "reel" ? <Clapperboard size={14} /> : <Grid2X2 size={14} />}
                  </span>
                </span>
              </Link>
              {isOwnProfile && contentTab === "archived" && (
                <button
                  type="button"
                  onClick={() => void restoreArchivedPost(post)}
                  aria-label="Unarchive post"
                  title="Restore to profile"
                  className="absolute bottom-2 right-2 z-10 inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-primary px-2.5 text-[11px] font-bold text-white shadow-lg"
                >
                  <ArchiveRestore size={13} /> Restore
                </button>
              )}
              {isOwnProfile && (
                <PostDeleteButton
                  post={post}
                  onDeleted={() => removeProfilePost(post.id)}
                  className="absolute left-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-lg border border-white/15 bg-black/50 text-white backdrop-blur-md transition hover:bg-red-500"
                />
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="py-16 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-full border border-line/[0.12]"><Grid2X2 size={26} /></span>
          <h2 className="mt-4 text-lg font-bold">{contentTab === "archived" ? "Archive is empty" : contentTab === "reposts" ? "No reposts yet" : contentTab === "saved" ? "No saved items yet" : contentTab === "reels" ? "No reels yet" : isOwnProfile ? "Share your first post" : "No posts yet"}</h2>
          <p className="mt-2 text-sm text-muted">{contentTab === "archived" ? "Archived posts and reels appear privately here." : contentTab === "reposts" ? "Posts and reels reposted will appear here." : contentTab === "saved" ? "Tap the bookmark icon on any post or reel to save it here." : contentTab === "reels" ? "Reels shared by this user will appear here." : isOwnProfile ? "Your posts will appear here." : "This user has not shared any posts."}</p>
          {isOwnProfile && <Link to="/create" className="mt-5 inline-flex rounded-full bg-primary px-5 py-3 text-sm font-bold text-white">{contentTab === "reels" ? "Create a reel" : "Create a post"}</Link>}
        </div>
      )}
      </>
      )}

      {editOpen && (
        <div className="fixed inset-0 z-[90] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="edit-profile-title">
          <form onSubmit={(event) => void saveProfile(event)} className="w-full max-w-md rounded-[24px] bg-canvas p-5 shadow-2xl">
            <div className="mb-5 flex items-center"><h2 id="edit-profile-title" className="text-lg font-extrabold">Edit profile</h2><button type="button" onClick={() => setEditOpen(false)} className="ml-auto grid h-9 w-9 place-items-center rounded-full bg-surface" aria-label="Close"><X size={18} /></button></div>
            <label className="mb-4 block text-xs font-bold">Username<input value={editedUsername} onChange={(event) => setEditedUsername(event.target.value)} maxLength={30} minLength={3} pattern="[A-Za-z0-9][A-Za-z0-9._]{1,28}[A-Za-z0-9]" autoComplete="username" required className="mt-2 h-11 w-full rounded-xl border border-line/[0.10] bg-surface px-3 text-sm outline-none" /></label>
            <label className="mb-4 block text-xs font-bold">Name<input value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={80} required className="mt-2 h-11 w-full rounded-xl border border-line/[0.10] bg-surface px-3 text-sm outline-none" /></label>
            <label className="mb-4 block text-xs font-bold">Bio<textarea value={bio} onChange={(event) => setBio(event.target.value)} maxLength={300} rows={3} className="mt-2 w-full rounded-xl border border-line/[0.10] bg-surface p-3 text-sm outline-none" /></label>
            <label className="mb-5 block text-xs font-bold">Website<input value={website} onChange={(event) => setWebsite(event.target.value)} maxLength={200} className="mt-2 h-11 w-full rounded-xl border border-line/[0.10] bg-surface px-3 text-sm outline-none" placeholder="https://example.com" /></label>
            <button disabled={saving} className="h-11 w-full rounded-xl bg-primary text-sm font-bold text-white disabled:opacity-60">{saving ? "Saving…" : "Save changes"}</button>
          </form>
        </div>
      )}

      {connectionType && (
        <ConnectionDialog
          title={connectionType === "followers" ? "Followers" : "Following"}
          users={connections}
          loading={connectionsLoading}
          error={connectionsError}
          onClose={() => setConnectionType(null)}
        />
      )}
      {avatarOpen && profile.avatar_url && (
        <div
          className="fixed inset-0 z-[110] grid place-items-center bg-black/90 p-5 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={`${profile.full_name}'s profile photo`}
          onClick={(event) => {
            if (event.target === event.currentTarget) setAvatarOpen(false);
          }}
        >
          <div className="relative flex max-h-full max-w-full flex-col items-center">
            <button onClick={() => setAvatarOpen(false)} className="absolute -right-2 -top-12 grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-white/10 text-white transition hover:bg-white/20" aria-label="Close profile photo"><X size={20} /></button>
            <img src={profile.avatar_url} alt={`${profile.full_name}'s profile photo`} className="max-h-[78dvh] max-w-[88vw] rounded-[28px] border border-white/15 object-contain shadow-2xl" />
            <p className="mt-3 text-sm font-bold text-white">{profile.full_name}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return <div className="min-w-0 rounded-2xl border border-line/[0.08] bg-canvas/45 px-1 py-3 text-center shadow-inner shadow-black/10"><b className="block text-base font-extrabold leading-5 sm:text-lg">{value}</b><span className="mt-1 block whitespace-nowrap text-[8px] font-semibold uppercase tracking-wide text-muted sm:text-[10px]">{label}</span></div>;
}

function ConnectionStat({ count, label, onClick }: { count: number; label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="min-w-0 rounded-2xl border border-line/[0.08] bg-canvas/45 px-1 py-3 text-center shadow-inner shadow-black/10 transition hover:border-primary/30 hover:bg-primary/[0.08]"><b className="block text-base font-extrabold leading-5 sm:text-lg">{count}</b><span className="mt-1 block whitespace-nowrap text-[8px] font-semibold uppercase tracking-wide text-muted sm:text-[10px]">{label}</span></button>;
}

function ConnectionDialog({ title, users, loading, error, onClose }: {
  title: string;
  users: SocialUser[];
  loading: boolean;
  error: string;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[90] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="connections-title">
      <section className="w-full max-w-sm overflow-hidden rounded-[24px] bg-canvas">
        <header className="flex h-14 items-center border-b border-line/[0.08] px-4"><h2 id="connections-title" className="font-bold">{title}</h2><button onClick={onClose} className="ml-auto grid h-9 w-9 place-items-center rounded-full bg-surface" aria-label="Close"><X size={17} /></button></header>
        <div className="max-h-[60vh] overflow-y-auto p-3">
          {loading && <p className="p-5 text-center text-sm text-muted">Loading…</p>}
          {error && <p role="alert" className="p-4 text-sm text-red-500">{error}</p>}
          {!loading && !error && !users.length && <p className="p-5 text-center text-sm text-muted">No accounts to show.</p>}
          {users.map((connection) => (
            <Link key={connection.id} to={`/profile/${encodeURIComponent(connection.username)}`} onClick={onClose} className="flex items-center gap-3 rounded-xl p-2 hover:bg-surface">
              <ProfileAvatar name={connection.full_name} avatarUrl={connection.avatar_url} size="sm" />
              <span className="min-w-0"><b className="block truncate text-sm">{connection.full_name}</b><span className="text-xs text-muted">@{connection.username}</span></span>
              <Users size={15} className="ml-auto text-muted" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function normalizeWebsite(website: string): string {
  return /^https?:\/\//i.test(website) ? website : `https://${website}`;
}
