export type PluginCapability = "source:torrent" | "source:stream" | "source:embed";

export interface PluginSettingField {
  key: string;
  label: string;
  type: "text" | "url" | "secret" | "boolean" | "select";
  default?: string | boolean;
  options?: Array<{ label: string; value: string }>;
  placeholder?: string;
}

export interface PluginManifestV1 {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  authors: string[];
  languages: string[];
  capabilities: PluginCapability[];
  entry: string;
  integrity?: string;
  requiresMal?: boolean;
  permissions: { hosts: string[]; embedOrigins?: string[]; needsProxy?: boolean };
  settingsSchema?: PluginSettingField[];
}

export interface InstalledPluginRecord {
  id: string;
  manifest: PluginManifestV1;
  enabled: boolean;
  settings: Record<string, string | boolean>;
  bundleCode: string | null;
  installedAt: number;
  updatedAt: number;
}

export interface SubtitleTrack {
  url: string;
  language: string;
  label: string;
  format: "vtt" | "ass" | "srt";
}

export type PlaybackSource =
  | { kind: "magnet"; uri: string; fileHint?: string }
  | { kind: "torrent"; url: string; fileHint?: string }
  | { kind: "hls" | "mp4"; url: string; subtitles?: SubtitleTrack[] }
  | { kind: "embed"; url: string; bridge?: "kodik" | "tsuki-v1" | "none" };

export interface PlaybackOption {
  id: string;
  label: string;
  language?: string;
  quality?: string;
  seeders?: number;
  source: PlaybackSource;
}

export interface ResolveRequest {
  catalog: { anilistId: number; malId: number | null; titles: string[] };
  episode: number;
}
