import { expect, test } from "@playwright/test";

test("hash routes keep the document in normal flow", async ({ page }) => {
  for (const [hash, name] of [
    ["#/", "home"],
    ["#/extensions", "extensions"],
    ["#/settings", "settings"],
    ["#/unknown", "not found"],
    ["#/anime/42?ep=3", "anime"],
  ]) {
    await page.goto("/" + hash);
    await expect(page).toHaveTitle("tsuki · " + name);
    expect(await page.locator("#tsuki_app").evaluate((root) => root.clientHeight)).toBeGreaterThan(
      0,
    );
  }
});

test("uses the saved theme before the app loads", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("tsuki:theme", "dark"));
  await page.route("**/*.js", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("#tsuki_app")).toBeEmpty();
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(10, 10, 10)");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
});

test("follows system preferences and shares changes across tabs", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-transitions-disabled", "");
  await expect(root).toHaveClass("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).not.toHaveClass("dark");
  const other = await context.newPage();
  await other.emulateMedia({ colorScheme: "light" });
  await other.goto("/");
  await expect(other).toHaveTitle("tsuki · home");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(other.locator("html")).toHaveClass("dark");
  expect(await page.evaluate(() => localStorage.getItem("tsuki:theme"))).toBe("dark");
  await other.reload();
  await expect(other.locator("html")).toHaveAttribute("data-transitions-disabled", "");
  await expect(other.locator("html")).toHaveClass("dark");
});

test("displays and dismisses window errors and promise rejections", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent("error", { message: "Page failed" }));
  });
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("Page failed");
  await page.getByRole("button", { name: "Dismiss error" }).click();
  await expect(alert).toHaveCount(0);
  await page.evaluate(() => {
    window.dispatchEvent(
      new PromiseRejectionEvent("unhandledrejection", {
        reason: new Error("Request failed"),
        promise: Promise.resolve(),
      }),
    );
  });
  await expect(alert).toHaveText("Request failed");
});

test("loads from a subpath without BroadcastChannel", async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "BroadcastChannel");
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith("/tsuki/")) return route.abort();
    url.pathname = url.pathname.slice("/tsuki".length);
    return route.continue({ url: url.href });
  });
  await page.goto("/tsuki/#/settings");
  await expect(page).toHaveTitle("tsuki · settings");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL("/tsuki/#/");
});
