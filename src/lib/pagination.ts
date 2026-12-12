export function getPaginationEntries(current: number, last: number, delta: number) {
  const entries: (number | "dots")[] = [];
  if (last < 1) return entries;
  entries.push(1);
  if (last === 1) return entries;

  const page = Math.min(last, Math.max(1, current));
  const radius = Math.max(0, Math.floor(delta));
  const start = Math.max(2, page - radius);
  const end = Math.min(last - 1, page + radius);
  if (start > 2) entries.push(start === 3 ? 2 : "dots");
  for (let n = start; n <= end; n++) entries.push(n);
  if (end < last - 1) entries.push(end === last - 2 ? last - 1 : "dots");
  entries.push(last);
  return entries;
}
