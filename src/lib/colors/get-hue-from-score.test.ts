import { expect, test } from "bun:test";
import { getHueFromScore } from "./get-hue-from-score";

test.each([
  [100, 160],
  [80, 100],
  [60, 40],
  [50, 10],
  [40, 0],
  [0, 0],
])("score %i maps to hue %i", (score, hue) => {
  expect(getHueFromScore(score)).toBe(hue);
});
