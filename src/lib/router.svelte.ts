import { createSubscriber } from "svelte/reactivity";

export type AppRoute =
  | { kind: "home" }
  | { kind: "anime"; id: number; episode: number }
  | { kind: "extensions" }
  | { kind: "settings" }
  | { kind: "not-found"; path: string };

function positiveInteger(value: string | null) {
  if (!value || !/^\d+$/.test(value)) return;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export function parseHashRoute(hash: string): AppRoute {
  const [path, query] = hash.replace(/^#/, "").split(/\?(.*)/s);
  if (!path || path === "/") return { kind: "home" };
  if (path === "/extensions") return { kind: "extensions" };
  if (path === "/settings") return { kind: "settings" };

  if (path.startsWith("/anime/")) {
    const id = positiveInteger(path.slice("/anime/".length));
    if (id) {
      const episode = positiveInteger(new URLSearchParams(query).get("ep")) ?? 1;
      return { kind: "anime", id, episode };
    }
  }
  return { kind: "not-found", path };
}

export function formatHashRoute(route: AppRoute): string {
  switch (route.kind) {
    case "home":
      return "#/";
    case "anime":
      return `#/anime/${route.id}` + (route.episode === 1 ? "" : `?ep=${route.episode}`);
    case "not-found":
      return "#" + route.path;
    default:
      return "#/" + route.kind;
  }
}

let invalidate: (() => void) | undefined;
const subscribe = createSubscriber((update) => {
  invalidate = update;
  window.addEventListener("hashchange", update);
  return () => {
    window.removeEventListener("hashchange", update);
    invalidate = undefined;
  };
});

export const router = {
  get route() {
    subscribe();
    return parseHashRoute(location.hash);
  },
  navigate(route: AppRoute) {
    location.hash = formatHashRoute(route);
  },
  replaceEpisode(animeId: number, episode: number) {
    const hash = formatHashRoute({ kind: "anime", id: animeId, episode });
    history.replaceState(history.state, "", hash);
    invalidate?.();
  },
};
