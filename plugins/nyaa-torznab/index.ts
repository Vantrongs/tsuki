function decode(value) {
  return value
    .trim()
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1")
    .replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (_, entity) => {
      if (entity.startsWith("#")) {
        const code = entity[1] === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return String.fromCodePoint(code);
      }
      return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" }[entity];
    });
}

function tag(item, name) {
  const match = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i").exec(
    item,
  );
  return match ? decode(match[1]) : "";
}

function attribute(element, name) {
  const match = new RegExp("\\s" + name + "\\s*=\\s*([\"'])(.*?)\\1", "i").exec(element);
  return match ? decode(match[2]) : "";
}

function sourceFor(item, attrs, isNyaa) {
  const enclosure = item.match(/<enclosure\b[^>]*>/i)?.[0] ?? "";
  const download = attribute(enclosure, "url");
  const link = tag(item, "link");
  const url = [download, link].find((url) => /^https:\/\//i.test(url));
  if (!isNyaa && url) return { kind: "torrent", url };

  const links = [attrs.get("magneturl"), link, download, tag(item, "guid")];
  const magnet = links.find((link) => /^magnet:\?/i.test(link));
  if (magnet) return { kind: "magnet", uri: magnet };
  const hash = attrs.get("infohash") || tag(item, "nyaa:infoHash");
  if (/^(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(hash)) {
    return { kind: "magnet", uri: "magnet:?xt=urn:btih:" + hash };
  }
  if (url) return { kind: "torrent", url };
}

function searchTitles(titles) {
  const latin = new Set();
  const native = new Set();
  for (const value of titles) {
    const title = value
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[:/\\|]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!title) continue;
    if (/\p{Script=Latin}/u.test(title)) latin.add(title);
    else native.add(title);
  }
  return latin.size ? latin : native;
}

export async function resolve(request, ctx) {
  const titles = searchTitles(request.catalog.titles);
  if (!titles.size) throw new Error("Missing anime title");
  const url = new URL(ctx.settings.endpoint || "https://nyaa.si/?page=rss&c=1_2");
  const isNyaa =
    url.hostname === "nyaa.si" ||
    url.searchParams.get("page") === "rss" ||
    /^\/(?:nyaa|rss)(?:\/|$)/i.test(url.pathname);
  if (isNyaa) {
    url.searchParams.set("page", "rss");
    url.searchParams.set("m", "1");
    if (!url.searchParams.has("c")) url.searchParams.set("c", "1_2");
  } else {
    url.searchParams.set("t", "search");
    if (ctx.settings.apiKey) url.searchParams.set("apikey", ctx.settings.apiKey);
  }
  const episode = String(request.episode).padStart(2, "0");
  for (const title of titles) {
    url.searchParams.set("q", title + " " + episode);
    const response = await ctx.fetch(url.href);
    const results = await readFeed(response, isNyaa);
    if (results.length) return results;
  }
  return [];
}

async function readFeed(response, isNyaa) {
  if (!response.ok) throw new Error("Feed request failed (HTTP " + response.status + ")");
  const xml = await response.text();
  if (!/<channel\b/i.test(xml) || /<error\b/i.test(xml)) throw new Error("Invalid RSS response");

  const results = [];
  for (const [, item] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const attrs = new Map();
    for (const [element] of item.matchAll(/<torznab:attr\b[^>]*>/gi)) {
      attrs.set(attribute(element, "name").toLowerCase(), attribute(element, "value"));
    }
    const source = sourceFor(item, attrs, isNyaa);
    const label = tag(item, "title");
    if (!source || !label) continue;
    const seeders = attrs.get("seeders") || tag(item, "nyaa:seeders");
    results.push({
      id: "nyaa-" + results.length,
      label,
      quality: label.match(/\b(?:360|480|540|720|1080|1440|2160)p\b/i)?.[0],
      seeders: /^\d+$/.test(seeders) ? Number(seeders) : undefined,
      source,
    });
  }
  return results;
}
