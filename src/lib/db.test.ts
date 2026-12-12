import { expect, test } from "bun:test";
import { getContinueWatchingPage, recordPlaybackProgress } from "./db";

const anime = {
  id: 8,
  idMal: null,
  title: "Test",
  titles: [],
  coverImage: null,
  status: null,
  averageScore: null,
  episodes: 12,
  nextAiringEpisode: null,
};
const progress = {
  episode: 1,
  positionSec: 0,
  durationSec: null,
  completed: false,
  pluginId: null,
  optionLabel: null,
};

test.each([0, -1, 1.5, Infinity, NaN])(
  "rejects invalid keys and pagination (%p)",
  async (value) => {
    await expect(getContinueWatchingPage(value, 24)).rejects.toThrow(RangeError);
    await expect(getContinueWatchingPage(1, value)).rejects.toThrow(RangeError);
    await expect(recordPlaybackProgress({ ...anime, id: value }, progress)).rejects.toThrow(
      RangeError,
    );
    await expect(recordPlaybackProgress(anime, { ...progress, episode: value })).rejects.toThrow(
      RangeError,
    );
  },
);

test.each([-1, Infinity, NaN])("rejects invalid times (%p)", async (value) => {
  await expect(recordPlaybackProgress(anime, { ...progress, positionSec: value })).rejects.toThrow(
    RangeError,
  );
  await expect(recordPlaybackProgress(anime, { ...progress, durationSec: value })).rejects.toThrow(
    RangeError,
  );
});
