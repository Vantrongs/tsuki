import * as db from "@/lib/db";
import type { AnimeSummary } from "@/types/anime";
import type { ContinueWatchingEntry } from "@/types/storage";
import { StorageState } from "./storage-state.svelte";

class HistoryStore extends StorageState {
  entries = $state.raw<ContinueWatchingEntry[]>([]);
  totalCount = $state(0);
  page = $state(1);
  #pageSize?: number;
  #requestedPage = 1;

  loadPage(page: number, pageSize: number) {
    this.#requestedPage = page;
    this.#pageSize = pageSize;
    return this.load(db.getContinueWatchingPage(page, pageSize), ({ entries, totalCount }) => {
      this.page = page;
      this.entries = entries;
      this.totalCount = totalCount;
    }).catch((error) => console.error("Could not load history", error));
  }

  #refresh() {
    if (this.#pageSize) return this.loadPage(this.#requestedPage, this.#pageSize);
  }

  connect() {
    const unsubscribe = db.onChange("history", () => this.#refresh());
    return () => {
      unsubscribe();
      this.#pageSize = undefined;
    };
  }

  recordProgress(anime: AnimeSummary, progress: db.PlaybackProgress, recordedAt: number) {
    return this.mutate(db.recordPlaybackProgress(anime, progress, recordedAt), () =>
      this.#refresh(),
    );
  }

  remove(animeId: number) {
    return this.mutate(db.removeContinueWatching(animeId), () => this.#refresh());
  }
}

export const historyStore = new HistoryStore();
