import type { SubtitleTrack } from "@/types/plugin";

function webVtt(cues: string[]) {
  if (!cues.length) throw new Error("No subtitle cues found.");
  return "WEBVTT\n\n" + cues.join("\n\n") + "\n";
}

function timestamp(value: string) {
  const match = /^(\d+):([0-5]\d):([0-5]\d)[.,](\d{1,3})$/.exec(value.trim());
  if (!match) throw new Error("Invalid subtitle timestamp.");
  const [, hours, minutes, seconds, fraction] = match;
  const ms = fraction.padEnd(3, "0");
  return {
    label: hours.padStart(2, "0") + ":" + minutes + ":" + seconds + "." + ms,
    time: ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(ms),
  };
}

function cue(start: ReturnType<typeof timestamp>, end: ReturnType<typeof timestamp>, text: string) {
  const payload = text
    .trim()
    .replace(/\n(?:[ \t]*\n)+/g, "\n")
    .replaceAll("-->", "--&gt;");
  if (!payload) throw new Error("Empty subtitle cue.");
  return start.label + " --> " + end.label + "\n" + payload;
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
      return cue(timestamp(timing[1]), timestamp(timing[2]), lines.join("\n"));
    }),
  );
}

function assDialogueText(text: string) {
  let drawing = false;
  let visible = "";
  let offset = 0;
  while (offset < text.length) {
    const open = text.indexOf("{", offset);
    const close = open < 0 ? -1 : text.indexOf("}", open + 1);
    if (close < 0) {
      if (!drawing) visible += text.slice(offset);
      break;
    }
    if (!drawing) visible += text.slice(offset, open);
    const block = text.slice(open + 1, close);
    let depth = 0;
    for (const [tag, value] of block.matchAll(/[()]|\\p(?![a-zA-Z])(-?\d*)/g)) {
      if (tag === "(") depth++;
      else if (tag === ")") depth = Math.max(0, depth - 1);
      else if (!depth) drawing = Number(value) > 0;
    }
    offset = close + 1;
  }
  return visible
    .replace(/\\[Nn]/g, "\n")
    .replace(/\\h/g, "\u00a0")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

const defaultColumns = { start: 1, end: 2, text: 9 };

export function assToVtt(input: string) {
  const cues: string[] = [];
  let section = "";
  let columns = defaultColumns;
  for (const line of input.split(/\r\n?|\n/)) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) {
      section = header[1].toLowerCase();
      columns = defaultColumns;
      continue;
    }
    if (section && section !== "events") continue;
    const format = section && /^\s*Format:(.*)$/i.exec(line);
    if (format) {
      const names = format[1]
        .toLowerCase()
        .split(",")
        .map((name) => name.trim());
      const start = names.indexOf("start");
      const end = names.indexOf("end");
      const text = names.indexOf("text");
      if (start < 0 || end < 0 || text !== names.length - 1) throw new Error("Invalid ASS format.");
      columns = { start, end, text };
      continue;
    }
    if (!/^\s*Dialogue:/i.test(line)) continue;
    let offset = line.indexOf(":") + 1;
    const fields: string[] = [];
    for (let i = 0; i < columns.text; i++) {
      const comma = line.indexOf(",", offset);
      if (comma < 0) throw new Error("Invalid ASS dialogue.");
      fields.push(line.slice(offset, comma));
      offset = comma + 1;
    }
    const start = timestamp(fields[columns.start]);
    const end = timestamp(fields[columns.end]);
    if (start.time >= end.time) continue;
    const text = assDialogueText(line.slice(offset));
    if (text.trim()) cues.push(cue(start, end, text));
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
