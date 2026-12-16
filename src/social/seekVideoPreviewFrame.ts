export function seekVideoPreviewFrame(video: HTMLVideoElement) {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    video.currentTime = Math.min(0.1, video.duration / 2);
  }
}
