function episodeLink(result, number) {
  const seasons = Object.values(result.seasons ?? {});
  for (const season of seasons) {
    const episode = season.episodes?.[number];
    if (typeof episode === "string") return episode;
    if (episode?.link) return episode.link;
  }
  if (seasons.some((season) => season.episodes)) return;
  if (!result.link || (result.last_episode && number > result.last_episode)) return;
  const url = new URL(result.link, "https://kodik.info");
  if (result.type?.includes("serial")) url.searchParams.set("episode", String(number));
  else if (number !== 1) return;
  return url.href;
}

export async function resolve(request, ctx) {
  const { malId } = request.catalog;
  const token = ctx.settings.token?.trim();
  if (!malId) throw new Error("Kodik requires a MyAnimeList ID");
  if (!token) throw new Error("Set the Kodik API token in Extensions");

  const url = new URL("https://kodikapi.com/search");
  url.searchParams.set("token", token);
  url.searchParams.set("shikimori_id", String(malId));
  url.searchParams.set("with_episodes", "true");
  const translations = new Map();
  const visited = new Set();

  while (true) {
    if (visited.has(url.href)) throw new Error("Repeated Kodik result page");
    visited.add(url.href);
    const response = await ctx.fetch(url.href);
    if (!response.ok) throw new Error("Kodik request failed (HTTP " + response.status + ")");
    const data = await response.json();
    if (data.error || !Array.isArray(data.results)) throw new Error("Invalid Kodik response");

    for (const result of data.results) {
      const translation = result.translation;
      if (!translation?.title) continue;
      const key = String(translation.id ?? translation.title);
      if (translations.has(key)) continue;
      const link = episodeLink(result, request.episode);
      if (!link) continue;
      const player = new URL(link, "https://kodik.info");
      translations.set(key, {
        id: "kodik-" + key,
        label: translation.title,
        language: "ru",
        quality: result.quality || undefined,
        source: { kind: "embed", url: player.href, bridge: "kodik" },
      });
    }
    if (!data.next_page) break;
    const next = new URL(data.next_page, url);
    if (next.origin !== url.origin || next.pathname !== url.pathname) {
      throw new Error("Unexpected Kodik pagination URL");
    }
    url.href = next.href;
  }
  return [...translations.values()];
}
