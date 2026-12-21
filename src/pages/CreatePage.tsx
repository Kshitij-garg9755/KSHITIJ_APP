import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Image,
  MapPin,
  Music,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  UserPlus,
  Video,
  X,
} from "lucide-react";
import { socialApi } from "@/social/api";

type FilterPreset = {
  id: string;
  label: string;
  css: string;
};

const FILTER_PRESETS: FilterPreset[] = [
  { id: "normal", label: "Normal", css: "none" },
  { id: "warm", label: "Warm", css: "contrast(1.06) saturate(1.22) sepia(0.18)" },
  { id: "cool", label: "Cool", css: "contrast(1.05) saturate(1.1) hue-rotate(-14deg)" },
  { id: "vintage", label: "Vintage", css: "sepia(0.45) contrast(1.12) brightness(0.96)" },
  { id: "bw", label: "B&W", css: "grayscale(1) contrast(1.18)" },
  { id: "vivid", label: "Vivid", css: "saturate(1.55) contrast(1.12)" },
  { id: "sunset", label: "Sunset", css: "sepia(0.28) saturate(1.45) hue-rotate(-10deg) brightness(1.03)" },
  { id: "fade", label: "Fade", css: "contrast(0.86) brightness(1.08) saturate(0.82)" },
];

type SelectedMedia = {
  file: File;
  preview: string;
  type: "image" | "video";
};

async function bakeFilterIntoImage(file: File, cssFilter: string): Promise<File> {
  if (!cssFilter || cssFilter === "none" || !file.type.startsWith("image/")) return file;
  return new Promise((resolve) => {
    const img = document.createElement("img");
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        resolve(file);
        return;
      }
      ctx.filter = cssFilter;
      ctx.drawImage(img, 0, 0);
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(url);
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }));
        },
        "image/jpeg",
        0.9,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export function CreatePage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"post" | "reel" | "story">("post");
  const [caption, setCaption] = useState("");
  const [location, setLocation] = useState("");
  const [musicTitle, setMusicTitle] = useState("");
  const [taggedUsers, setTaggedUsers] = useState("");
  const [mediaList, setMediaList] = useState<SelectedMedia[]>([]);
  const [activeSlide, setActiveSlide] = useState(0);
  const [selectedFilter, setSelectedFilter] = useState<FilterPreset>(FILTER_PRESETS[0]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    return () => {
      mediaList.forEach((item) => URL.revokeObjectURL(item.preview));
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  }

  async function startCamera(nextFacing: "environment" | "user" = facingMode) {
    setError("");
    stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera is not supported on this device or browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
        audio: false,
      });
      streamRef.current = stream;
      setFacingMode(nextFacing);
      setCameraOpen(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 50);
    } catch {
      setError("Could not access camera. Please allow camera permission.");
    }
  }

  function capturePhoto() {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1080;
    canvas.height = video.videoHeight || 1080;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.filter = selectedFilter.css;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const captured = new File([blob], `kshitij-${Date.now()}.jpg`, { type: "image/jpeg" });
        const item: SelectedMedia = {
          file: captured,
          preview: URL.createObjectURL(captured),
          type: "image",
        };
        setMediaList((prev) => (mode === "post" ? [...prev, item].slice(0, 10) : [item]));
        setActiveSlide((prev) => (mode === "post" ? Math.min(prev + (mediaList.length > 0 ? 1 : 0), 9) : 0));
        setSelectedFilter(FILTER_PRESETS[0]); // Already baked in
        stopCamera();
      },
      "image/jpeg",
      0.92,
    );
  }

  function addFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError("");
    const incoming: SelectedMedia[] = Array.from(files).map((file) => ({
      file,
      preview: URL.createObjectURL(file),
      type: file.type.startsWith("video/") ? "video" : "image",
    }));
    if (mode === "post") {
      setMediaList((prev) => {
        const merged = [...prev, ...incoming].slice(0, 10);
        if (prev.length === 0) setActiveSlide(0);
        return merged;
      });
    } else {
      mediaList.forEach((m) => URL.revokeObjectURL(m.preview));
      setMediaList([incoming[0]]);
      setActiveSlide(0);
    }
  }

  function removeSlide(idx: number) {
    setMediaList((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.preview);
      const next = prev.filter((_, i) => i !== idx);
      setActiveSlide((cur) => Math.max(0, Math.min(cur, next.length - 1)));
      return next;
    });
  }

  async function publish() {
    if (mode !== "post" && mediaList.length === 0) {
      setError(`Choose a ${mode === "story" ? "photo or video" : "video"} before publishing.`);
      return;
    }
    if (mode === "reel" && mediaList[0] && mediaList[0].type !== "video") {
      setError("Reels require a video file.");
      return;
    }

    setPublishing(true);
    setError("");
    try {
      const processedFiles = await Promise.all(
        mediaList.map((item) =>
          item.type === "image" ? bakeFilterIntoImage(item.file, selectedFilter.css) : Promise.resolve(item.file),
        ),
      );
      if (mode === "story") {
        await socialApi.createStory(processedFiles[0], caption.trim());
        navigate("/");
      } else {
        await socialApi.createPost({
          caption: caption.trim(),
          kind: mode,
          files: processedFiles,
          location: location.trim() || undefined,
          musicTitle: musicTitle.trim() || undefined,
          taggedUsers: taggedUsers.trim() || undefined,
        });
        navigate(mode === "reel" ? "/reels" : "/");
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not publish this post.");
    } finally {
      setPublishing(false);
    }
  }

  const currentMedia = mediaList[activeSlide];

  return (
    <div className="mx-auto max-w-[1040px] px-4 pb-24 pt-5 md:py-7">
      <header className="mb-5 flex items-center gap-2">
        <button onClick={() => navigate(-1)} className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface md:hidden" aria-label="Back">
          <ArrowLeft />
        </button>
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-primary">Creator Studio</p>
          <h1 className="text-xl font-extrabold">Create</h1>
        </div>
        <button
          disabled={publishing}
          onClick={() => void publish()}
          className="ml-auto h-10 rounded-full bg-gradient-to-r from-primary via-fuchsia-500 to-secondary px-6 text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(118,87,245,0.35)] transition hover:brightness-110 disabled:opacity-60"
        >
          {publishing ? "Publishing…" : "Publish"}
        </button>
      </header>

      {error && <p role="alert" className="mb-4 rounded-2xl bg-red-500/10 p-4 text-sm text-red-500">{error}</p>}

      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_350px]">
        <section className="overflow-hidden rounded-[26px] border border-line/[0.10] bg-surface shadow-[0_14px_40px_rgba(0,0,0,0.12)]">
          <div className="flex border-b border-line/[0.08] p-2">
            {(["post", "reel", "story"] as const).map((item) => (
              <button
                key={item}
                onClick={() => {
                  setMode(item);
                  setError("");
                  stopCamera();
                  if (item === "reel" && mediaList.length > 1) {
                    setMediaList((prev) => prev.slice(0, 1));
                    setActiveSlide(0);
                  }
                }}
                className={`h-10 flex-1 rounded-xl text-xs font-extrabold uppercase tracking-wider transition ${
                  mode === item ? "bg-gradient-to-r from-primary/20 to-secondary/15 text-primary" : "text-muted hover:text-ink"
                }`}
              >
                {item}
              </button>
            ))}
          </div>

          <div className="p-4">
            {cameraOpen ? (
              <div className="relative aspect-[4/3] overflow-hidden rounded-[20px] bg-black">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  style={{ filter: selectedFilter.css }}
                  className="h-full w-full object-cover"
                />
                <div className="absolute right-3 top-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void startCamera(facingMode === "environment" ? "user" : "environment")}
                    aria-label="Switch camera"
                    className="grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md"
                  >
                    <RefreshCw size={17} />
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    aria-label="Close camera"
                    className="grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md"
                  >
                    <X size={18} />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={capturePhoto}
                  aria-label="Capture photo"
                  className="absolute bottom-5 left-1/2 grid h-16 w-16 -translate-x-1/2 place-items-center rounded-full border-4 border-white bg-white/25 backdrop-blur-md transition active:scale-90"
                >
                  <span className="h-11 w-11 rounded-full bg-white" />
                </button>
              </div>
            ) : currentMedia ? (
              <div className="relative aspect-[4/3] overflow-hidden rounded-[20px] bg-black">
                {currentMedia.type === "video" ? (
                  <video src={currentMedia.preview} controls className="h-full w-full object-contain" />
                ) : (
                  <img
                    src={currentMedia.preview}
                    alt="Upload preview"
                    style={{ filter: selectedFilter.css }}
                    className="h-full w-full object-cover transition-[filter] duration-200"
                  />
                )}
                {mediaList.length > 1 && (
                  <>
                    <span className="absolute left-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-md">
                      {activeSlide + 1} / {mediaList.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveSlide((cur) => Math.max(0, cur - 1))}
                      disabled={activeSlide === 0}
                      className="absolute left-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white disabled:opacity-30"
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSlide((cur) => Math.min(mediaList.length - 1, cur + 1))}
                      disabled={activeSlide === mediaList.length - 1}
                      className="absolute right-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white disabled:opacity-30"
                    >
                      <ChevronRight size={18} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => removeSlide(activeSlide)}
                  className="absolute right-3 top-3 inline-flex h-9 items-center gap-1 rounded-full bg-black/65 px-3 text-xs font-bold text-white backdrop-blur-md hover:bg-red-500"
                >
                  <Trash2 size={13} /> Remove
                </button>
              </div>
            ) : (
              <div className="grid aspect-[4/3] w-full place-items-center rounded-[20px] border border-dashed border-line/[0.18] bg-gradient-to-br from-elevated/60 to-primary/[0.04] p-6 text-center">
                <div className="flex flex-col items-center">
                  <span className="mb-3 grid h-16 w-16 place-items-center rounded-full bg-gradient-to-br from-primary to-fuchsia-500 text-white shadow-lg">
                    {mode === "reel" ? <Video size={26} /> : <Image size={26} />}
                  </span>
                  <b className="text-sm text-ink">
                    {mode === "reel" ? "Choose a video for your reel" : mode === "story" ? "Choose a story photo or video" : "Choose 1–10 photos or videos (Carousel)"}
                  </b>
                  <span className="mt-1 text-xs text-muted">Apply live filters & snap straight from camera</span>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => inputRef.current?.click()}
                      className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-xs font-bold text-white"
                    >
                      <Image size={15} /> Gallery
                    </button>
                    {mode !== "reel" && (
                      <button
                        type="button"
                        onClick={() => void startCamera()}
                        className="inline-flex h-10 items-center gap-2 rounded-full border border-line/[0.14] bg-surface px-5 text-xs font-bold text-ink hover:bg-elevated"
                      >
                        <Camera size={15} /> Open Camera
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Carousel thumbnails strip */}
            {mode === "post" && mediaList.length > 0 && (
              <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1">
                {mediaList.map((item, idx) => (
                  <button
                    key={item.preview}
                    type="button"
                    onClick={() => setActiveSlide(idx)}
                    className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border-2 transition ${
                      idx === activeSlide ? "border-primary scale-105" : "border-transparent opacity-70"
                    }`}
                  >
                    {item.type === "video" ? (
                      <video src={item.preview} className="h-full w-full object-cover" />
                    ) : (
                      <img src={item.preview} alt={`Slide ${idx + 1}`} className="h-full w-full object-cover" />
                    )}
                  </button>
                ))}
                {mediaList.length < 10 && (
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="grid h-14 w-14 shrink-0 place-items-center rounded-xl border border-dashed border-line/[0.20] text-muted hover:border-primary hover:text-primary"
                    aria-label="Add another photo or video"
                  >
                    <Plus size={18} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="grid h-14 w-14 shrink-0 place-items-center rounded-xl border border-dashed border-line/[0.20] text-muted hover:border-primary hover:text-primary"
                  aria-label="Capture photo from camera"
                >
                  <Camera size={18} />
                </button>
              </div>
            )}

            {/* Live Filters Strip (for camera or photo) */}
            {(cameraOpen || (currentMedia && currentMedia.type === "image")) && (
              <div className="mt-4">
                <p className="mb-2 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-muted">
                  <Sparkles size={13} className="text-primary" /> Live Filters
                </p>
                <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                  {FILTER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedFilter(preset)}
                      className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                        selectedFilter.id === preset.id
                          ? "bg-gradient-to-r from-primary to-fuchsia-500 text-white shadow"
                          : "bg-elevated text-muted hover:text-ink"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <input
              ref={inputRef}
              type="file"
              multiple={mode === "post"}
              accept={mode === "reel" ? "video/mp4,video/webm" : "image/jpeg,image/png,image/webp,video/mp4,video/webm"}
              className="hidden"
              onChange={(event) => {
                addFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>
        </section>

        <section className="space-y-3">
          <div className="rounded-[22px] border border-line/[0.10] bg-surface p-4 shadow-sm">
            <label className="text-xs font-bold text-muted" htmlFor="caption">Caption</label>
            <textarea
              id="caption"
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
              maxLength={mode === "story" ? 500 : 2200}
              className="mt-2 h-28 w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted"
              placeholder="Write a caption… use #hashtags to get discovered"
            />
            <p className="text-right text-[11px] text-muted">{caption.length}/{mode === "story" ? 500 : 2200}</p>
          </div>

          {mode !== "story" && (
            <div className="space-y-3 rounded-[22px] border border-line/[0.10] bg-surface p-4 shadow-sm">
              <label className="flex items-center gap-2.5 rounded-xl bg-elevated/70 px-3 py-2.5">
                <MapPin size={16} className="shrink-0 text-primary" />
                <input
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  maxLength={100}
                  placeholder="Add location (e.g. Mumbai, India)"
                  className="w-full bg-transparent text-xs outline-none placeholder:text-muted"
                />
              </label>
              <label className="flex items-center gap-2.5 rounded-xl bg-elevated/70 px-3 py-2.5">
                <Music size={16} className="shrink-0 text-fuchsia-400" />
                <input
                  value={musicTitle}
                  onChange={(event) => setMusicTitle(event.target.value)}
                  maxLength={100}
                  placeholder="Music / Audio title (e.g. Kesariya · Arijit)"
                  className="w-full bg-transparent text-xs outline-none placeholder:text-muted"
                />
              </label>
              <label className="flex items-center gap-2.5 rounded-xl bg-elevated/70 px-3 py-2.5">
                <UserPlus size={16} className="shrink-0 text-sky-400" />
                <input
                  value={taggedUsers}
                  onChange={(event) => setTaggedUsers(event.target.value)}
                  maxLength={300}
                  placeholder="Tag people (comma separated: @rahul, @priya)"
                  className="w-full bg-transparent text-xs outline-none placeholder:text-muted"
                />
              </label>
            </div>
          )}

          <p className="rounded-2xl border border-line/[0.08] bg-surface/60 p-4 text-xs leading-5 text-muted">
            Posts, reels, and stories are saved securely on KSHITIJ. Photos with filters are rendered in HD before uploading. Carousels support up to 10 photos/videos!
          </p>
        </section>
      </div>
    </div>
  );
}
