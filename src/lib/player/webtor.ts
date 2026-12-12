import type { PlaybackSource, SubtitleTrack } from "@/types/plugin";

export interface WebtorConfig {
  baseUrl: string;
  apiKey: string;
}

export interface WebtorFileItem {
  id: string;
  path: string;
  name: string;
  size: number;
  mediaFormat: string;
}

type Reason = "missing-url" | "mixed-content" | "auth" | "cors-or-unreachable" | "http-error";
type ConnectionResult = { ok: true } | { ok: false; reason: Reason; message: string };

export class WebtorError extends Error {
  constructor(
    readonly reason: Reason,
    message: string,
  ) {
    super(message);
  }
}

function endpoint(baseUrl: string) {
  const url = /[?#]/.test(baseUrl) ? null : URL.parse(baseUrl.trim());
  if (!url || url.username || url.password) {
    throw new WebtorError("missing-url", "Configure a valid Webtor URL in Settings.");
  }
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
  ) {
    throw new WebtorError(
      "mixed-content",
      "Use HTTPS for Webtor to avoid mixed content. HTTP is allowed only on localhost and 127.0.0.1.",
    );
  }
  return url.href.replace(/\/+$/, "").replace(/\/api\/v1$/, "") + "/api/v1";
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function identifier(value: unknown) {
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : text(value);
  if (!id || id === "." || id === "..")
    throw new Error("Webtor returned an invalid resource or file ID.");
  return id;
}

function readFile(item: unknown): WebtorFileItem {
  if (!object(item)) throw new Error("Invalid Webtor file entry.");
  const path = text(item.path) || text(item.name);
  if (!path) throw new Error("Webtor returned a file without a path.");
  return {
    id: identifier(item.id ?? item.index),
    path,
    name: text(item.name) || path.split(/[\\/]/).at(-1)!,
    size: typeof item.size === "number" && item.size >= 0 ? item.size : 0,
    mediaFormat: text(item.mediaFormat ?? item.media_format),
  };
}

function mediaUrl(value: unknown, base: string) {
  const raw = text(value);
  const url = raw && URL.parse(raw, base);
  return url && ["http:", "https:"].includes(url.protocol) ? url.href : "";
}

function readExport(data: unknown, base: string) {
  if (!object(data)) throw new Error("Invalid Webtor export.");
  const items = Array.isArray(data.exportItems)
    ? data.exportItems.filter(object).filter((item) => text(item.url))
    : [];
  const stream =
    object(data.exports) && object(data.exports.stream)
      ? data.exports.stream
      : (items.find((item) =>
          /^(hls|stream)$/i.test(text(item.type ?? item.kind ?? item.format)),
        ) ??
        items.find((item) => /\.m3u8(?:[?#]|$)/i.test(text(item.url))) ??
        items.find((item) => !item.type && !item.kind && item.url));
  const tag = object(stream?.html_tag) ? stream.html_tag : undefined;
  const url = mediaUrl(stream?.url ?? data.url, base);
  if (!url)
    throw new Error("Webtor returned no playable HLS stream. Choose another file or retry.");
  const subtitles: SubtitleTrack[] = [];
  for (const list of [
    data.subtitles,
    stream?.subtitles,
    tag?.tracks,
    items.filter((item) => /^subtitles?$/i.test(text(item.type ?? item.kind))),
  ]) {
    if (!Array.isArray(list)) continue;
    for (const track of list) {
      if (!object(track)) continue;
      const src = mediaUrl(track.url ?? track.src, base);
      if (!src || subtitles.some((sub) => sub.url === src)) continue;
      const language = text(track.language ?? track.srclang ?? track.lang) || "und";
      const format = (text(track.format) || new URL(src).pathname.split(".").at(-1)!).toLowerCase();
      subtitles.push({
        url: src,
        language,
        label: text(track.label) || language,
        format: format === "ass" || format === "srt" ? format : "vtt",
      });
    }
  }
  return { url, subtitles };
}

async function request(url: string, signal: AbortSignal, init: RequestInit, target = "Webtor") {
  signal.throwIfAborted();
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal });
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof TypeError)) throw error;
    throw new WebtorError(
      "cors-or-unreachable",
      "Unable to reach the server. Check the URL, HTTPS, local network access and CORS permissions for this site.",
    );
  }
  if (!response.ok) {
    if (target === "Webtor" && (response.status === 401 || response.status === 403)) {
      throw new WebtorError("auth", "Webtor denied access. Check the API key in Settings.");
    }
    throw new WebtorError(
      "http-error",
      target + " request failed (HTTP " + response.status + "). Check the URL and retry.",
    );
  }
  return response;
}

export class WebtorClient {
  readonly #base: string;
  readonly #headers = new Headers();

  constructor(config: WebtorConfig) {
    this.#base = endpoint(config.baseUrl);
    const key = config.apiKey.trim();
    if (key) this.#headers.set("Authorization", "Bearer " + key);
  }

  async #json(path: string, signal: AbortSignal, body?: BodyInit): Promise<unknown> {
    const headers = new Headers(this.#headers);
    if (body !== undefined) headers.set("Content-Type", "application/octet-stream");
    const result = await request(this.#base + path, signal, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body,
    });
    try {
      const data: unknown = await result.json();
      signal.throwIfAborted();
      return data;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof SyntaxError)) throw error;
      throw new WebtorError(
        "http-error",
        "Expected JSON from Webtor. Check the server URL in Settings.",
      );
    }
  }

  async probe(signal: AbortSignal) {
    const profile = await this.#json("/profile", signal);
    if (!object(profile))
      throw new WebtorError("http-error", "Unexpected Webtor profile response.");
  }

  async createResource(
    source: Extract<PlaybackSource, { kind: "magnet" | "torrent" }>,
    signal: AbortSignal,
  ) {
    const body =
      source.kind === "magnet"
        ? source.uri
        : await (await request(source.url, signal, { credentials: "omit" }, "Torrent")).blob();
    const data = await this.#json("/resource", signal, body);
    if (!object(data)) throw new Error("Invalid Webtor resource.");
    return { resourceId: identifier(data.resourceId ?? data.id) };
  }

  async listResourceFiles(resourceId: string, signal: AbortSignal) {
    const files: WebtorFileItem[] = [];
    const path =
      "/resource/" + encodeURIComponent(identifier(resourceId)) + "/list?output=list&limit=100";
    let offset = 0;
    while (true) {
      const data = await this.#json(path + "&offset=" + offset, signal);
      const items = object(data) ? (data.items ?? data.files) : data;
      if (!Array.isArray(items)) throw new Error("Invalid Webtor file list.");
      for (const item of items) {
        if (object(item) && item.type === "directory") continue;
        files.push(readFile(item));
      }
      offset += items.length;
      if (!object(data) || typeof data.items_count !== "number" || offset >= data.items_count)
        return files;
      if (!items.length) throw new Error("Webtor returned an incomplete file list.");
    }
  }

  #export(resourceId: string, fileId: string, signal: AbortSignal, query: string) {
    const path =
      "/resource/" +
      encodeURIComponent(identifier(resourceId)) +
      "/export/" +
      encodeURIComponent(identifier(fileId));
    return this.#json(path + query, signal);
  }

  async exportFileStream(resourceId: string, fileId: string, signal: AbortSignal) {
    const data = await this.#export(resourceId, fileId, signal, "?types=stream");
    return readExport(data, this.#base);
  }

  async exportSubtitle(
    resourceId: string,
    file: WebtorFileItem,
    signal: AbortSignal,
  ): Promise<SubtitleTrack> {
    const data = await this.#export(resourceId, file.id, signal, "?types=download");
    const download = object(data) && object(data.exports) ? data.exports.download : data;
    const url = object(download) && mediaUrl(download.url, this.#base);
    if (!url) throw new Error("Webtor could not export " + file.name);
    const format = file.path.split(".").at(-1)?.toLowerCase();
    if (format !== "vtt" && format !== "srt" && format !== "ass")
      throw new Error("Unsupported subtitle format for " + file.name);
    const language = file.path.match(/\.([a-z]{2,3})\.[^.]+$/i)?.[1] ?? "und";
    const segments = file.path.split(/[\\/]/);
    const dir = segments.slice(0, -1).join("/");
    return { url, language, label: dir ? dir + " · " + file.name : file.name, format };
  }
}

export async function testWebtorConnection(
  config: WebtorConfig,
  signal: AbortSignal,
): Promise<ConnectionResult> {
  try {
    await new WebtorClient(config).probe(signal);
    return { ok: true };
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof WebtorError)) throw error;
    return { ok: false, reason: error.reason, message: error.message };
  }
}
