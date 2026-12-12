import type { InstalledPluginRecord, PluginManifestV1 } from "@/types/plugin";
import { parsePluginUrl, validateManifestV1, verifySubresourceIntegrity } from "./manifest";

async function download(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const target = parsePluginUrl(url);
  if (!target) throw new Error("Use an HTTPS or local development URL");
  const response = await fetch(target.href, {
    signal,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error(`Download failed (HTTP ${response.status})`);
  return response;
}

export async function fetchManifest(url: string, signal: AbortSignal) {
  const response = await download(url, signal);
  const result = validateManifestV1(await response.json());
  if (!result.ok) throw new Error(result.error);
  return result.manifest;
}

export async function fetchCatalog(url: string, signal: AbortSignal) {
  const response = await download(url, signal);
  const data: unknown = await response.json();
  const entries = data && typeof data === "object" && "plugins" in data ? data.plugins : data;
  if (!Array.isArray(entries)) throw new Error("Expected an array of plugin manifests");
  const manifests = new Map<string, PluginManifestV1>();
  const warnings: string[] = [];
  for (const [index, input] of entries.entries()) {
    const result = validateManifestV1(input);
    if (!result.ok) warnings.push(`Entry ${index + 1} — ${result.error}`);
    else if (manifests.has(result.manifest.id)) {
      warnings.push(`Entry ${index + 1} — duplicate ID ${result.manifest.id}`);
    } else manifests.set(result.manifest.id, result.manifest);
  }
  return { manifests: [...manifests.values()], warnings };
}

export async function loadPluginCode(
  manifest: PluginManifestV1,
  signal: AbortSignal,
  installedCode?: string | null,
) {
  signal.throwIfAborted();
  let code = installedCode;
  if (code == null) {
    const response = await download(manifest.entry, signal);
    // Keep the BOM when re-encoding for SRI and reject malformed UTF-8.
    code = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      await response.arrayBuffer(),
    );
  }
  if (!code.trim()) throw new Error("Empty plugin bundle");
  if (manifest.integrity && !(await verifySubresourceIntegrity(code, manifest.integrity))) {
    throw new Error("Plugin integrity check failed");
  }
  signal.throwIfAborted();
  return code;
}

export async function downloadAndVerifyPlugin(
  manifest: PluginManifestV1,
  signal: AbortSignal,
): Promise<InstalledPluginRecord> {
  const result = validateManifestV1(manifest);
  if (!result.ok) throw new Error(result.error);
  const bundleCode = await loadPluginCode(manifest, signal);
  const settings: InstalledPluginRecord["settings"] = {};
  for (const field of manifest.settingsSchema ?? []) {
    if (field.default !== undefined) settings[field.key] = field.default;
  }
  const now = Date.now();
  return {
    id: manifest.id,
    manifest,
    enabled: true,
    settings,
    bundleCode,
    installedAt: now,
    updatedAt: now,
  };
}
