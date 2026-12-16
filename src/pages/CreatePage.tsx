import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Image, Video } from "lucide-react";
import { socialApi } from "@/social/api";

export function CreatePage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"post" | "reel" | "story">("post");
  const [caption, setCaption] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewType, setPreviewType] = useState<"image" | "video">("image");
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function selectFile(file?: File) {
    if (!file) return;
    if (preview) URL.revokeObjectURL(preview);
    setFile(file);
    setPreviewType(file.type.startsWith("video/") ? "video" : "image");
    setPreview(URL.createObjectURL(file));
    setError("");
  }

  async function publish() {
    if (mode !== "post" && !file) {
      setError(`Choose a ${mode === "story" ? "photo or video" : "video"} before publishing.`);
      return;
    }
    if (mode === "reel" && file && !file.type.startsWith("video/")) {
      setError("Reels require a video file.");
      return;
    }

    setPublishing(true);
    setError("");
    try {
      if (mode === "story") {
        if (!file) {
          setError("Choose a photo or video before publishing a story.");
          return;
        }
        await socialApi.createStory(file, caption.trim());
        navigate("/");
      } else {
        await socialApi.createPost({ caption: caption.trim(), kind: mode, file: file ?? undefined });
        navigate(mode === "reel" ? "/reels" : "/");
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not publish this post.");
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="mx-auto max-w-[980px] px-4 pb-24 pt-5 md:py-7">
      <header className="mb-5 flex items-center">
        <button onClick={() => navigate(-1)} className="mr-2 grid h-10 w-10 place-items-center md:hidden" aria-label="Back"><ArrowLeft /></button>
        <h1 className="text-xl font-extrabold">Create</h1>
        <button disabled={publishing} onClick={publish} className="ml-auto h-10 rounded-full bg-primary px-5 text-sm font-bold text-white disabled:opacity-60">
          {publishing ? "Publishing…" : "Publish"}
        </button>
      </header>
      {error && <p role="alert" className="mb-4 rounded-2xl bg-red-500/10 p-4 text-sm text-red-500">{error}</p>}
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_340px]">
        <section className="overflow-hidden rounded-[24px] border border-line/[0.08] bg-surface">
          <div className="flex border-b border-line/[0.08] p-2">
            {(["post", "reel", "story"] as const).map((item) => (
              <button key={item} onClick={() => { setMode(item); setError(""); }} className={`h-10 flex-1 rounded-xl text-sm font-bold capitalize ${mode === item ? "bg-elevated" : "text-muted"}`}>{item}</button>
            ))}
          </div>
          <div className="p-4">
            {preview ? (
              <div className="relative aspect-[4/3] overflow-hidden rounded-[18px] bg-elevated">
                {previewType === "video" ? <video src={preview} controls className="h-full w-full object-cover" /> : <img src={preview} alt="Upload preview" className="h-full w-full object-cover" />}
                <button onClick={() => { setFile(null); setPreview(null); }} className="absolute right-3 top-3 rounded-full bg-black/60 px-3 py-1.5 text-xs font-bold text-white">Remove</button>
              </div>
            ) : (
              <button onClick={() => inputRef.current?.click()} className="focus-ring grid aspect-[4/3] w-full place-items-center rounded-[18px] border border-dashed border-line/[0.16] bg-elevated/40 text-muted">
                <span className="flex flex-col items-center">
                  <span className="mb-3 grid h-14 w-14 place-items-center rounded-full bg-primary text-white">{mode === "reel" ? <Video size={24} /> : <Image size={24} />}</span>
                  <b className="text-sm text-ink">{mode === "reel" ? "Choose a video" : mode === "story" ? "Choose a story photo or video" : "Choose a photo or video"}</b>
                  <span className="mt-1 text-xs">Files upload to your KSHITIJ server</span>
                </span>
              </button>
            )}
            <input ref={inputRef} type="file" accept={mode === "reel" ? "video/mp4,video/webm" : "image/jpeg,image/png,image/webp,video/mp4,video/webm"} className="hidden" onChange={(event) => selectFile(event.target.files?.[0])} />
          </div>
        </section>
        <section>
          <div className="rounded-[20px] border border-line/[0.08] bg-surface p-4">
            <label className="text-xs font-bold text-muted" htmlFor="caption">Caption</label>
            <textarea id="caption" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={mode === "story" ? 500 : 2200} className="mt-2 h-28 w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted" placeholder="Write a caption…" />
            <p className="text-right text-[11px] text-muted">{caption.length}/{mode === "story" ? 500 : 2200}</p>
          </div>
          <p className="mt-3 rounded-2xl border border-line/[0.08] p-4 text-xs leading-5 text-muted">
            Posts, reels, and stories are stored on your KSHITIJ server. Stories expire after 24 hours. Tagging and location controls are not available yet.
          </p>
        </section>
      </div>
    </div>
  );
}
