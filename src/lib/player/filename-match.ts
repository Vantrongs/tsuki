import type { WebtorFileItem } from "./webtor";

export const isVideoFile = (path: string) =>
  /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|mpg|mpeg|ogm|flv|wmv)$/i.test(path);
export const isSubtitleFile = (path: string) => /\.(vtt|srt|ass)$/i.test(path);

function stem(path: string) {
  return path
    .split(/[\\/]/)
    .at(-1)!
    .replace(/\.[^.]+$/, "")
    .toLowerCase();
}

const patterns = [
  /(?:^|[^a-z0-9])s\d+[ ._-]*e(\d{1,4})(?:v\d+)?(?![a-z0-9])/,
  /(?:^|[^a-z0-9])(?:episode|ep|e)[ ._-]*(\d{1,4})(?:v\d+)?(?![a-z0-9])/,
  /[-–—]\s*(\d{1,4})(?:v\d+)?(?![a-z0-9])/,
  /(?:^|[ ._[(])(\d{1,4})(?:v\d+)?(?=$|[ ._\])])/,
];

function episodeMatch(path: string) {
  const name = stem(path);
  if (/(?:^|[^a-z0-9])(?:nc)?(?:op|ed|pv|ova)\d*(?:v\d+)?(?![a-z0-9])/.test(name)) {
    return null;
  }
  const clean = name
    .replace(/\[[a-f\d]{8}\]|\b\d{3,4}x\d{3,4}\b|\b(?:19|20)\d{2}\b|\bseason[ ._-]*\d+\b/g, " ")
    .replace(/(?:aac|ddp?|flac|ac3|\b)[257]\.[01](?:ch)?\b/g, " ")
    .replace(/\b(?:x|h\.?)(?:264|265)\b|\b\d+[ -]?bit\b|\b\d{3,4}[pi]\b/g, " ");
  for (const [rank, pattern] of patterns.entries()) {
    const match = clean.match(pattern);
    if (match) return { episode: Number(match[1]), rank };
  }
  return null;
}

export function extractEpisodeNumberFromFilename(path: string): number | null {
  return episodeMatch(path)?.episode ?? null;
}

export function pickBestTorrentFile(
  files: WebtorFileItem[],
  targetEpisode: number,
  fileHint?: string,
): WebtorFileItem | null {
  const videos = files.filter((file) => isVideoFile(file.path));
  if (fileHint) {
    const hint = fileHint.toLowerCase();
    const hinted =
      videos.find((file) => file.path.toLowerCase() === hint) ??
      videos.find((file) => file.name.toLowerCase() === hint);
    if (hinted) return hinted;
  }
  if (videos.length === 1) return videos[0];
  let best: WebtorFileItem | null = null;
  let rank = Infinity;
  for (const file of videos) {
    const match = episodeMatch(file.path);
    if (match?.episode === targetEpisode && match.rank < rank) {
      best = file;
      rank = match.rank;
    }
  }
  return best;
}

function season(path: string) {
  const match = /(?:^|[^a-z0-9])s(?:eason)?[ ._-]*(\d+)(?=e\d|[^a-z0-9]|$)/i.exec(path);
  return match ? Number(match[1]) : null;
}

export function matchingSubtitles(files: WebtorFileItem[], video: WebtorFileItem) {
  const base = stem(video.path);
  const episode = extractEpisodeNumberFromFilename(video.path);
  const videoSeason = season(video.path);
  return files.filter(({ path }) => {
    if (!isSubtitleFile(path)) return false;
    const subSeason = season(path);
    if (videoSeason !== null && subSeason !== null && videoSeason !== subSeason) return false;
    const sub = stem(path);
    if (sub === base || sub.startsWith(base + ".")) return true;
    return episode !== null && episode === extractEpisodeNumberFromFilename(path);
  });
}
