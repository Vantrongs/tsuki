import { expect, test } from "bun:test";
import { formatHashRoute, parseHashRoute, type AppRoute } from "./router.svelte";

const routes: [string, AppRoute][] = [
  ["#/", { kind: "home" }],
  ["#/anime/15", { kind: "anime", id: 15, episode: 1 }],
  ["#/anime/15?ep=4", { kind: "anime", id: 15, episode: 4 }],
  ["#/extensions", { kind: "extensions" }],
  ["#/settings", { kind: "settings" }],
  ["#/missing", { kind: "not-found", path: "/missing" }],
];

test.each(routes)("round trips %s", (hash, route) => {
  expect(parseHashRoute(hash)).toEqual(route);
  expect(formatHashRoute(route)).toBe(hash);
});

test("handles initial visits and unrelated query parameters", () => {
  expect(parseHashRoute("")).toEqual({ kind: "home" });
  expect(parseHashRoute("#/anime/20?other=true&ep=5")).toEqual({
    kind: "anime",
    id: 20,
    episode: 5,
  });
});

test.each(["", "0", "-1", "3.2", "1e9", "2x", "2/3", "9007199254740992"])(
  "rejects invalid numbers (%s)",
  (value) => {
    const path = "/anime/" + value;
    expect(parseHashRoute("#" + path + "?ep=2")).toEqual({ kind: "not-found", path });
    expect(parseHashRoute("#/anime/1?ep=" + value)).toEqual({ kind: "anime", id: 1, episode: 1 });
  },
);
