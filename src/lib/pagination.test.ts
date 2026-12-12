import { expect, test } from "bun:test";
import { getPaginationEntries } from "./pagination";

test("empty, single and adjacent pages need no gaps", () => {
  expect(getPaginationEntries(1, 0, 2)).toEqual([]);
  expect(getPaginationEntries(4, 1, 2)).toEqual([1]);
  expect(getPaginationEntries(1, 2, 0)).toEqual([1, 2]);
  expect(getPaginationEntries(3, 5, 0)).toEqual([1, 2, 3, 4, 5]);
});

test("clamps the current page and shows each boundary once", () => {
  expect(getPaginationEntries(-2, 10, 1)).toEqual([1, 2, "dots", 10]);
  expect(getPaginationEntries(12, 10, 1)).toEqual([1, "dots", 9, 10]);
  expect(getPaginationEntries(2, 3, 5)).toEqual([1, 2, 3]);
});

test("visits only the window even with billions of pages", () => {
  expect(getPaginationEntries(100, 4_000_000_000, 1)).toEqual([
    1,
    "dots",
    99,
    100,
    101,
    "dots",
    4_000_000_000,
  ]);
});
