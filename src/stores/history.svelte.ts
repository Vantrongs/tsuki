import * as db from "@/lib/db";
import type { AnimeSummary } from "@/types/anime";
import type { ContinueWatchingEntry } from "@/types/storage";
import { StorageState } from "./storage-state.svelte";

class HistoryStore extends StorageState {
  entries = $state.raw<ContinueWatchingEntry[]>([]);
  totalCount = $state(0);
  page = $state(1);
  #pageSize?: number;

  loadPage(page: number, pageSize: number) {
    this.page = page;
    this.#pageSize = pageSize;
    return this.load(db.getContinueWatchingPage(page, pageSize), ({ entries, totalCount }) => {
      this.entries = entries;
      this.totalCount = totalCount;
    });
  }

  #refresh() {
    if (this.#pageSize) return this.loadPage(this.page, this.#pageSize);
  }

  connect() {
    const unsubscribe = db.onChange("history", () => this.#refresh());
    return () => {
      unsubscribe();
      this.#pageSize = undefined;
    };
  }

  recordProgress(anime: AnimeSummary, progress: db.PlaybackProgress) {
    return this.load(db.recordPlaybackProgress(anime, progress), () => this.#refresh());
  }

  remove(animeId: number) {
    return this.load(db.removeContinueWatching(animeId), () => this.#refresh());
  }
}

export const historyStore = new HistoryStore();
