import type { AnimeStatus } from "./anime";

export type ThemePreference = "system" | "light" | "dark";

export interface Settings {
  theme: ThemePreference;
  transitions: boolean;
  hideEpisodeImages: boolean;
  confirmDelete: boolean;
  historyPageSize: number;
  webtorBaseUrl: string;
  webtorApiKey: string;
  corsProxyUrl: string;
  catalogUrl: string;
}

export interface ContinueWatchingEntry {
  animeId: number;
  idMal: number | null;
  title: string;
  coverImage: string | null;
  status: AnimeStatus | null;
  averageScore: number | null;
  episodes: number | null;
  currentEpisode: number;
  positionSec: number;
  durationSec: number | null;
  updatedAt: number;
}

export interface EpisodeProgress {
  animeId: number;
  episode: number;
  positionSec: number;
  durationSec: number | null;
  completed: boolean;
  pluginId: string | null;
  optionLabel: string | null;
  updatedAt: number;
}
