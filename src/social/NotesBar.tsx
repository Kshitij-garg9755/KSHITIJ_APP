import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { BadgeCheck, MessageCircle, Plus, Trash2, X } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { useAuth } from "@/auth/useAuth";
import { socialApi, type UserNote } from "@/social/api";
import { formatRelativeTime } from "@/social/formatRelativeTime";

const NOTE_EMOJIS = ["", "✨", "🔥", "🎧", "☕", "🚀", "😎", "❤️", "🌙", "📚"];

export function NotesBar({ myAvatarUrl }: { myAvatarUrl: string | null }) {
  const { user } = useAuth();
  const [notes, setNotes] = useState<UserNote[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [selectedNote, setSelectedNote] = useState<UserNote | null>(null);
  const [draft, setDraft] = useState("");
  const [emoji, setEmoji] = useState("✨");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    socialApi.listNotes()
      .then(({ notes: loaded }) => {
        if (active) setNotes(loaded);
      })
      .catch(() => {
        // Non-critical strip
      });
    return () => {
      active = false;
    };
  }, []);

  const myNote = notes.find((item) => item.user_id === user?.id) ?? null;
  const otherNotes = notes.filter((item) => item.user_id !== user?.id);

  function openComposer() {
    setDraft(myNote?.body ?? "");
    setEmoji(myNote?.emoji ?? "✨");
    setError("");
    setComposerOpen(true);
  }

  async function saveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError("");
    try {
      const { note } = await socialApi.upsertNote(trimmed, emoji);
      setNotes((current) => [note, ...current.filter((item) => item.user_id !== note.user_id)]);
      setComposerOpen(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not save note.");
    } finally {
      setSaving(false);
    }
  }

  async function removeNote() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await socialApi.deleteNote();
      setNotes((current) => current.filter((item) => item.user_id !== user?.id));
      setComposerOpen(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not delete note.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <section className="mb-4 rounded-[22px] border border-line/[0.08] bg-surface/85 px-3 pb-3 pt-4 sm:px-4" aria-label="Notes">
        <div className="mb-2 flex items-center justify-between px-1">
          <h2 className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted">Notes · 24h</h2>
          <span className="text-[10px] text-muted">Share a quick thought</span>
        </div>
        <div className="no-scrollbar flex items-end gap-3 overflow-x-auto pb-1 pt-5">
          {/* Your Note */}
          <button
            type="button"
            onClick={openComposer}
            className="group relative flex w-[76px] shrink-0 flex-col items-center gap-1.5"
          >
            <span className="absolute -top-5 left-1/2 z-10 max-w-[82px] -translate-x-1/2 truncate rounded-2xl border border-line/[0.12] bg-elevated px-2.5 py-1 text-[10px] font-semibold text-ink shadow-md">
              {myNote ? `${myNote.emoji ? `${myNote.emoji} ` : ""}${myNote.body}` : "Note…"}
            </span>
            <span className="relative">
              <ProfileAvatar name={user?.full_name || "You"} avatarUrl={myAvatarUrl} size="md" className="h-14 w-14 ring-2 ring-line/[0.12]" />
              {!myNote && (
                <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full border-2 border-surface bg-primary text-white">
                  <Plus size={11} strokeWidth={3} />
                </span>
              )}
            </span>
            <span className="w-full truncate text-center text-[11px] font-semibold text-ink">
              {myNote ? "Your note" : "Add note"}
            </span>
          </button>

          {/* Friends' Notes */}
          {otherNotes.map((note) => (
            <button
              key={note.user_id}
              type="button"
              onClick={() => setSelectedNote(note)}
              className="group relative flex w-[76px] shrink-0 flex-col items-center gap-1.5"
            >
              <span className="absolute -top-5 left-1/2 z-10 max-w-[82px] -translate-x-1/2 truncate rounded-2xl border border-primary/25 bg-elevated px-2.5 py-1 text-[10px] font-semibold text-ink shadow-md">
                {note.emoji ? `${note.emoji} ` : ""}{note.body}
              </span>
              <ProfileAvatar name={note.full_name} avatarUrl={note.avatar_url} size="md" className="h-14 w-14 ring-2 ring-primary/30 transition group-hover:scale-105" />
              <span className="flex w-full items-center justify-center gap-0.5 truncate text-center text-[11px] font-medium text-muted group-hover:text-ink">
                <span className="truncate">{note.username}</span>
                {note.is_verified && <BadgeCheck size={12} className="shrink-0 text-sky-500" />}
              </span>
            </button>
          ))}
        </div>
      </section>

      {composerOpen && (
        <div
          className="fixed inset-0 z-[130] grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget && !saving) setComposerOpen(false);
          }}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="note-composer-title" className="animate-sheet-up w-full max-w-sm overflow-hidden rounded-[26px] border border-line/[0.10] bg-surface p-5 shadow-2xl">
            <header className="mb-4 flex items-center">
              <h2 id="note-composer-title" className="text-base font-extrabold">{myNote ? "Edit your note" : "New note"}</h2>
              <button type="button" onClick={() => setComposerOpen(false)} aria-label="Close note dialog" className="ml-auto grid h-8 w-8 place-items-center rounded-full bg-elevated text-muted">
                <X size={16} />
              </button>
            </header>
            <div className="mb-4 flex flex-col items-center">
              <span className="mb-2 max-w-full rounded-2xl border border-line/[0.12] bg-elevated px-4 py-2 text-center text-xs font-semibold shadow-sm">
                {emoji ? `${emoji} ` : ""}{draft.trim() || "Share a thought…"}
              </span>
              <ProfileAvatar name={user?.full_name || "You"} avatarUrl={myAvatarUrl} size="lg" />
            </div>
            <div className="no-scrollbar mb-3 flex gap-1 overflow-x-auto pb-1">
              {NOTE_EMOJIS.map((item) => (
                <button
                  key={item || "none"}
                  type="button"
                  onClick={() => setEmoji(item)}
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-base transition ${emoji === item ? "bg-primary/20 ring-2 ring-primary" : "bg-elevated hover:bg-elevated/80"}`}
                >
                  {item || "—"}
                </button>
              ))}
            </div>
            <form onSubmit={saveNote}>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={60}
                placeholder="What's on your mind? (max 60)"
                className="h-11 w-full rounded-xl border border-line/[0.10] bg-canvas px-4 text-sm outline-none focus:border-primary"
              />
              <p className="mt-1 text-right text-[10px] text-muted">{draft.length}/60 · Disappears after 24 hours</p>
              {error && <p role="alert" className="mt-2 text-xs text-red-500">{error}</p>}
              <div className="mt-4 flex gap-2">
                {myNote && (
                  <button
                    type="button"
                    onClick={() => void removeNote()}
                    disabled={saving}
                    className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-red-500/10 px-4 text-xs font-bold text-red-500"
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                )}
                <button
                  type="submit"
                  disabled={!draft.trim() || saving}
                  className="h-11 flex-1 rounded-xl bg-primary text-sm font-bold text-white disabled:opacity-50"
                >
                  {saving ? "Sharing…" : "Share note"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {selectedNote && (
        <div
          className="fixed inset-0 z-[130] grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedNote(null);
          }}
        >
          <section role="dialog" aria-modal="true" className="animate-sheet-up w-full max-w-xs overflow-hidden rounded-[26px] border border-line/[0.10] bg-surface p-5 text-center shadow-2xl">
            <div className="mb-3 flex justify-end">
              <button type="button" onClick={() => setSelectedNote(null)} aria-label="Close note" className="grid h-8 w-8 place-items-center rounded-full bg-elevated text-muted">
                <X size={16} />
              </button>
            </div>
            <p className="mb-3 inline-block rounded-2xl border border-primary/25 bg-elevated px-4 py-2 text-sm font-bold shadow">
              {selectedNote.emoji ? `${selectedNote.emoji} ` : ""}{selectedNote.body}
            </p>
            <div className="mx-auto mb-2 flex justify-center">
              <ProfileAvatar name={selectedNote.full_name} avatarUrl={selectedNote.avatar_url} size="lg" />
            </div>
            <p className="flex items-center justify-center gap-1 text-sm font-extrabold">
              {selectedNote.full_name}
              {selectedNote.is_verified && <BadgeCheck size={15} className="text-sky-500" />}
            </p>
            <p className="text-xs text-muted">@{selectedNote.username} · {formatRelativeTime(selectedNote.created_at)}</p>
            <Link
              to={`/messages?userId=${selectedNote.user_id}`}
              onClick={() => setSelectedNote(null)}
              className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-white"
            >
              <MessageCircle size={16} /> Reply in messages
            </Link>
          </section>
        </div>
      )}
    </>
  );
}
