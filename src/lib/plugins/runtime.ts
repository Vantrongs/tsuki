import type { InstalledPluginRecord, PlaybackOption, ResolveRequest } from "@/types/plugin";

export async function resolveFromPlugin(
  _plugin: InstalledPluginRecord,
  _request: ResolveRequest,
  signal: AbortSignal,
): Promise<PlaybackOption[]> {
  signal.throwIfAborted();
  return [];
}
