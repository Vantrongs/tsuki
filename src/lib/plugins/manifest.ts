import type { InstalledPluginRecord, PlaybackOption, PluginManifestV1 } from "@/types/plugin";

const semver =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][a-zA-Z0-9-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][a-zA-Z0-9-]*))*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/;
const sri = /^(sha256|sha384|sha512)-[A-Za-z0-9+/=]+$/;
const slug = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const capabilities = new Set(["source:torrent", "source:stream", "source:embed"]);

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(text);
}

export function parsePluginUrl(value: unknown): URL | null {
  if (!text(value) || /[\s\\\p{Cc}]/u.test(value)) return null;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || /[@%*]/.test(authority) || authority.endsWith(":")) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "http:" && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(authority)) {
      return null;
    }
    if (
      !url.hostname.startsWith("[") &&
      !url.hostname.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

function originPattern(value: string) {
  if (!/^https?:\/\/[^/?#]+\/?$/i.test(value)) return null;
  const wildcard = /^https:\/\/\*\./i.test(value);
  const url = parsePluginUrl(value.replace(/^https:\/\/\*\./i, "https://"));
  if (!url || (wildcard && (!url.hostname.includes(".") || /^[\d.]+$/.test(url.hostname)))) {
    return null;
  }
  return { url, wildcard };
}

export function isHostPermitted(targetUrl: string, allowedHosts: string[]): boolean {
  const target = parsePluginUrl(targetUrl);
  return (
    !!target &&
    allowedHosts.some((host) => {
      const pattern = originPattern(host);
      if (!pattern) return false;
      const { url, wildcard } = pattern;
      return wildcard
        ? target.protocol === url.protocol &&
            target.port === url.port &&
            target.hostname.endsWith("." + url.hostname)
        : target.origin === url.origin;
    })
  );
}

function validSchema(input: unknown): boolean {
  if (!Array.isArray(input)) return false;
  const keys = new Set<string>();
  for (const field of input) {
    if (
      !object(field) ||
      !text(field.key) ||
      keys.has(field.key) ||
      field.key in Object.prototype ||
      !text(field.label) ||
      !text(field.type) ||
      !["text", "url", "secret", "boolean", "select"].includes(field.type) ||
      (field.placeholder !== undefined && typeof field.placeholder !== "string")
    )
      return false;
    keys.add(field.key);
    const value = field.default;
    if (value !== undefined && typeof value !== (field.type === "boolean" ? "boolean" : "string")) {
      return false;
    }
    if (field.type === "url" && value && !parsePluginUrl(value)) return false;
    if (field.type === "select") {
      if (!Array.isArray(field.options) || !field.options.length) return false;
      const values = new Set<string>();
      for (const option of field.options) {
        if (
          !object(option) ||
          !text(option.label) ||
          !text(option.value) ||
          values.has(option.value)
        )
          return false;
        values.add(option.value);
      }
      if (value !== undefined && (!text(value) || !values.has(value))) return false;
    } else if (field.options !== undefined) return false;
  }
  return true;
}

export function validateManifestV1(
  input: unknown,
): { ok: true; manifest: PluginManifestV1 } | { ok: false; error: string } {
  const invalid = (field: string) => ({ ok: false as const, error: "Invalid manifest " + field });
  if (!object(input) || input.schemaVersion !== 1) return invalid("schemaVersion");
  if (!text(input.id) || !slug.test(input.id)) return invalid("id");
  if (!text(input.name)) return invalid("name");
  if (!text(input.version) || !semver.test(input.version)) return invalid("version");
  if (!strings(input.authors) || !strings(input.languages)) return invalid("authors or languages");
  if (input.description !== undefined && typeof input.description !== "string") {
    return invalid("description");
  }
  if (input.requiresMal !== undefined && typeof input.requiresMal !== "boolean")
    return invalid("requiresMal");
  if (!parsePluginUrl(input.entry)) return invalid("entry URL");
  if (
    !strings(input.capabilities) ||
    !input.capabilities.length ||
    !input.capabilities.every((value) => capabilities.has(value))
  )
    return invalid("capabilities");
  const permissions = input.permissions;
  if (
    !object(permissions) ||
    !strings(permissions.hosts) ||
    !permissions.hosts.every(originPattern)
  )
    return invalid("permissions.hosts");
  const { embedOrigins } = permissions;
  if (
    (embedOrigins !== undefined &&
      (!strings(embedOrigins) || !embedOrigins.every(originPattern))) ||
    (input.capabilities.includes("source:embed") && !embedOrigins?.length)
  ) {
    return invalid("permissions.embedOrigins");
  }
  if (permissions.needsProxy !== undefined && typeof permissions.needsProxy !== "boolean") {
    return invalid("permissions.needsProxy");
  }
  if (input.integrity !== undefined && (!text(input.integrity) || !sri.test(input.integrity))) {
    return invalid("integrity");
  }
  if (input.settingsSchema !== undefined && !validSchema(input.settingsSchema)) {
    return invalid("settingsSchema");
  }
  return { ok: true, manifest: input as unknown as PluginManifestV1 };
}

export async function verifySubresourceIntegrity(
  code: string,
  integrity: string,
): Promise<boolean> {
  const algorithm = sri.exec(integrity)?.[1];
  if (!algorithm || !globalThis.crypto?.subtle) return false;
  const digest = await crypto.subtle.digest(
    "SHA-" + algorithm.slice(3),
    new TextEncoder().encode(code),
  );
  return integrity === algorithm + "-" + btoa(String.fromCharCode(...new Uint8Array(digest)));
}

export function manifestContractKey(manifest: PluginManifestV1): string {
  const { version, entry, integrity, capabilities, permissions, settingsSchema, requiresMal } =
    manifest;
  const sorted = (values: string[] = []) => [...new Set(values)].sort();
  return JSON.stringify({
    version,
    entry,
    integrity,
    capabilities: sorted(capabilities),
    permissions: {
      hosts: sorted(permissions.hosts),
      embedOrigins: sorted(permissions.embedOrigins),
      needsProxy: permissions.needsProxy ?? false,
    },
    settingsSchema: (settingsSchema ?? []).map(
      ({ key, label, type, default: initial, placeholder, options }) => ({
        key,
        label,
        type,
        default: initial,
        placeholder,
        options: options?.map(({ label, value }) => ({ label, value })),
      }),
    ),
    requiresMal,
  });
}

export function pluginSettings(manifest: PluginManifestV1, previous?: InstalledPluginRecord) {
  const settings: InstalledPluginRecord["settings"] = {};
  const types = new Map(previous?.manifest.settingsSchema?.map((field) => [field.key, field.type]));
  for (const field of manifest.settingsSchema ?? []) {
    const value = previous?.settings[field.key];
    if (
      value !== undefined &&
      typeof value === (field.type === "boolean" ? "boolean" : "string") &&
      types.get(field.key) === field.type &&
      (field.type !== "select" || field.options?.some((option) => option.value === value))
    ) {
      settings[field.key] = value;
    } else {
      const initial = field.default ?? field.options?.[0]?.value;
      if (initial !== undefined) settings[field.key] = initial;
    }
  }
  return settings;
}

export function diffPermissions(oldManifest: PluginManifestV1, newManifest: PluginManifestV1) {
  const added = (before: string[] = [], after: string[] = []) => {
    const previous = new Set(before);
    return [...new Set(after)].filter((host) => !previous.has(host));
  };
  return {
    addedHosts: added(oldManifest.permissions.hosts, newManifest.permissions.hosts),
    addedEmbedOrigins: added(
      oldManifest.permissions.embedOrigins,
      newManifest.permissions.embedOrigins,
    ),
  };
}

function validMagnet(uri: unknown) {
  if (!text(uri) || !/^magnet:\?/i.test(uri) || /\s/.test(uri)) return false;
  return new URL(uri).searchParams
    .getAll("xt")
    .some((xt) => /^urn:(?:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})|btmh:1220[a-f0-9]{64})$/i.test(xt));
}

function https(url: unknown) {
  return parsePluginUrl(url)?.protocol === "https:";
}

function validSubtitles(input: unknown) {
  if (!Array.isArray(input)) return false;
  for (const track of input) {
    if (
      !object(track) ||
      !https(track.url) ||
      !text(track.language) ||
      !text(track.label) ||
      (track.format !== "vtt" && track.format !== "srt" && track.format !== "ass")
    )
      return false;
  }
  return true;
}

function validSource(
  value: unknown,
  origins: string[],
  declared: PluginManifestV1["capabilities"],
) {
  if (!object(value)) return false;
  switch (value.kind) {
    case "magnet":
    case "torrent":
      return (
        declared.includes("source:torrent") &&
        (value.fileHint === undefined || text(value.fileHint)) &&
        (value.kind === "magnet" ? validMagnet(value.uri) : https(value.url))
      );
    case "hls":
    case "mp4":
      return (
        declared.includes("source:stream") &&
        https(value.url) &&
        (value.subtitles === undefined || validSubtitles(value.subtitles))
      );
    case "embed":
      return (
        declared.includes("source:embed") &&
        text(value.url) &&
        isHostPermitted(value.url, origins) &&
        (value.bridge === undefined ||
          value.bridge === "kodik" ||
          value.bridge === "tsuki-v1" ||
          value.bridge === "none")
      );
    default:
      return false;
  }
}

export function validatePlaybackOptions(
  raw: unknown,
  allowedEmbedOrigins: string[],
  declared: PluginManifestV1["capabilities"],
): PlaybackOption[] {
  if (!Array.isArray(raw)) throw new TypeError("Expected an array of playback options");
  const ids = new Set<string>();
  for (const item of raw) {
    if (
      !object(item) ||
      !text(item.id) ||
      ids.has(item.id) ||
      !text(item.label) ||
      (item.language !== undefined && !text(item.language)) ||
      (item.quality !== undefined && !text(item.quality)) ||
      (item.seeders !== undefined &&
        !(
          typeof item.seeders === "number" &&
          Number.isSafeInteger(item.seeders) &&
          item.seeders >= 0
        )) ||
      !validSource(item.source, allowedEmbedOrigins, declared)
    ) {
      throw new TypeError("Invalid playback option");
    }
    ids.add(item.id);
  }
  return raw;
}
