const maxHue = 160;
const degreesPerPoint = 3;

export function getHueFromScore(score: number) {
  return Math.max(0, maxHue - (100 - score) * degreesPerPoint);
}
