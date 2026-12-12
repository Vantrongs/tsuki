import type { SubtitleTrack } from "@/types/plugin";

function webVtt(cues: string[]) {
  if (!cues.length) throw new Error("No subtitle cues found.");
  return "WEBVTT\n\n" + cues.join("\n\n") + "\n";
}

function cue(start: string, end: string, text: string) {
  function timestamp(value: string) {
    const match = /^(\d+):([0-5]\d):([0-5]\d)[.,](\d{1,3})$/.exec(value.trim());
    if (!match) throw new Error("Invalid subtitle timestamp.");
    const [, hours, minutes, seconds, fraction] = match;
    return hours.padStart(2, "0") + ":" + minutes + ":" + seconds + "." + fraction.padEnd(3, "0");
  }
  const payload = text
    .trim()
    .replace(/\n(?:[ \t]*\n)+/g, "\n")
    .replaceAll("-->", "--&gt;");
  if (!payload) throw new Error("Empty subtitle cue.");
  return timestamp(start) + " --> " + timestamp(end) + "\n" + payload;
}

export function srtToVtt(input: string) {
  const blocks = input
    .trim()
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/);
  return webVtt(
    blocks.map((block) => {
      const lines = block.split("\n");
      if (/^\d+\s*$/.test(lines[0])) lines.shift();
      const timing = lines.shift()?.match(/^(\S+)\s*-->\s*(\S+)/);
      if (!timing) throw new Error("Invalid SRT cue.");
      return cue(timing[1], timing[2], lines.join("\n"));
    }),
  );
}

export function assToVtt(input: string) {
  const cues: string[] = [];
  for (const line of input.split(/\r\n?|\n/)) {
    if (!/^\s*Dialogue:/i.test(line)) continue;
    // The tenth ASS field is free text and can itself contain commas.
    const fields = line.split(",");
    if (fields.length < 10) throw new Error("Invalid ASS dialogue.");
    const text = fields
      .slice(9)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\[Nn]/g, "\n")
      .replace(/\\h/g, "\u00a0")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    if (text.trim()) cues.push(cue(fields[1], fields[2], text));
  }
  return webVtt(cues);
}

export async function toVttTrackUrl(track: SubtitleTrack, signal: AbortSignal) {
  signal.throwIfAborted();
  if (track.format === "vtt") return track.url;
  const response = await fetch(track.url, { signal, credentials: "omit" });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const input = await response.text();
  signal.throwIfAborted();
  const data = track.format === "srt" ? srtToVtt(input) : assToVtt(input);
  return URL.createObjectURL(new Blob([data], { type: "text/vtt" }));
}
