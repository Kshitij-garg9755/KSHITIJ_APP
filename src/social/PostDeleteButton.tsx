import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import { useAuth } from "@/auth/useAuth";
import { socialApi, type SocialPost } from "@/social/api";

type PostDeleteButtonProps = {
  post: SocialPost;
  dark?: boolean;
  className?: string;
  onDeleted?: () => void;
};

export function PostDeleteButton({ post, dark = false, className, onDeleted }: PostDeleteButtonProps) {
  const { user } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!confirming) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) setConfirming(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [confirming, deleting]);

  if (user?.id !== post.author_id) return null;

  const contentType = post.kind === "reel" ? "reel" : "post";

  async function deletePost() {
    setDeleting(true);
    setError("");
    try {
      const result = await socialApi.deletePost(post.id);
      if (!result.deleted) throw new Error(`Could not delete this ${contentType}.`);
      setConfirming(false);
      onDeleted?.();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : `Could not delete this ${contentType}.`);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError("");
          setConfirming(true);
        }}
        className={className ?? `grid h-9 w-9 place-items-center rounded-full transition focus-ring ${dark ? "text-white hover:bg-red-500/20 hover:text-red-300" : "text-muted hover:bg-red-500/10 hover:text-red-500"}`}
        aria-label={`Delete ${contentType}`}
        title={`Delete ${contentType}`}
      >
        <Trash2 size={18} />
      </button>
      {confirming && createPortal(
        <div
          className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget && !deleting) setConfirming(false);
          }}
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-post-title"
            aria-describedby="delete-post-description"
            className="w-full max-w-sm rounded-[24px] border border-line/[0.10] bg-surface p-5 shadow-2xl"
          >
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-red-500/10 text-red-500">
              <Trash2 size={20} />
            </span>
            <h2 id="delete-post-title" className="mt-4 text-lg font-extrabold">Delete this {contentType}?</h2>
            <p id="delete-post-description" className="mt-2 text-sm leading-6 text-muted">
              This will permanently remove your {contentType} and its likes and comments. This action cannot be undone.
            </p>
            {error && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={deleting}
                className="h-11 flex-1 rounded-xl border border-line/[0.10] text-sm font-bold text-muted transition hover:bg-elevated disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void deletePost()}
                disabled={deleting}
                className="h-11 flex-1 rounded-xl bg-red-500 text-sm font-bold text-white transition hover:bg-red-600 disabled:opacity-60"
              >
                {deleting ? "Deleting…" : "Delete"}
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
