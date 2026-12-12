export type AnimeStatus = "FINISHED" | "RELEASING" | "NOT_YET_RELEASED" | "CANCELLED" | "HIATUS";

export interface StreamingEpisode {
  title: string;
  thumbnail: string | null;
  url: string | null;
}

export interface AnimeSummary {
  id: number;
  idMal: number | null;
  title: string;
  titles: string[];
  coverImage: string | null;
  status: AnimeStatus | null;
  averageScore: number | null;
  episodes: number | null;
  nextAiringEpisode: number | null;
}

export type AnimeDetail = AnimeSummary & {
  description: string | null;
  seasonYear: number | null;
  format: string | null;
  streamingEpisodes: StreamingEpisode[];
};

export interface EpisodeItem {
  number: number;
  title: string;
  description: string | null;
  thumbnail: string | null;
  url: string | null;
}
