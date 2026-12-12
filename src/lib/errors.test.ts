import { expect, test } from "bun:test";
import { normalizeError } from "./errors";

test("keeps the original exception and available location", () => {
  const error = new Error("failed");
  expect(
    normalizeError(new ErrorEvent("error", { error, filename: "app.js", lineno: 9, colno: 2 })),
  ).toEqual({ message: "failed", detail: error.stack, source: "app.js:9:2" });
});

test("omits missing coordinates and filenames", () => {
  expect(normalizeError(new ErrorEvent("error", { message: "failed" }))).toEqual({
    message: "failed",
  });
  expect(
    normalizeError(new ErrorEvent("error", { filename: "app.js", message: "failed" })),
  ).toEqual({ message: "failed", source: "app.js" });
});

test("handles primitive rejection reasons", () => {
  for (const reason of ["failed", false, 0, null, undefined, Symbol("test")]) {
    expect(normalizeError(reason)).toEqual({ message: String(reason) });
  }
});
