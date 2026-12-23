export const youtubeIdFromUrl = (url: string): string | null => {
  const m = url.trim().match(/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|live\/|embed\/)|youtu\.be\/|youtube-nocookie\.com\/embed\/)([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : null;
};
export const youtubeIdFromLine = (line: string): string | null => {
  const t = line.trim();
  if (!/^https?:\/\/\S+$/.test(t)) return null;
  return youtubeIdFromUrl(t);
};
export const youtubeThumbnail = (content: string): string | null => {
  for (const line of content.split('\n')) {
    const id = youtubeIdFromLine(line);
    if (id) return `https://img.youtube.com/vi/${id}/mqdefault.jpg`;
  }
  return null;
};
export const youtubeEmbedHtml = (id: string): string =>
  `<div class="yt-embed" style="position:relative;aspect-ratio:16/9;max-width:100%;margin:8px 0"><iframe src="https://www.youtube-nocookie.com/embed/${id}" title="YouTube" loading="lazy" allowfullscreen style="position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:8px"></iframe></div>`;
