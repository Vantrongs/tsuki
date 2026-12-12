import { expect, type Page } from "@playwright/test";

function media(id: number, title: string, idMal: number | null) {
  return {
    id,
    idMal,
    title: { english: title, romaji: null, native: null },
    episodes: 1200,
    coverImage: null,
    status: null,
    averageScore: null,
    nextAiringEpisode: null,
  };
}

export async function mockAniList(page: Page, detailReady?: Promise<void>) {
  await page.route("https://graphql.anilist.co/", async (route) => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes("SearchNumeric")) {
      expect(variables).toMatchObject({ search: "86", id: 86, idMal: 86 });
      const exact = media(86, "Exact ID", 42);
      return route.fulfill({
        json: {
          data: {
            byId: { media: [exact] },
            byIdMal: { media: [] },
            bySearch: {
              media: [media(99, "86 EIGHTY-SIX", 12), exact, media(21, "No MAL ID", null)],
            },
          },
        },
      });
    }
    expect(query).toContain("DetailById");
    await detailReady;
    await route.fulfill({
      json: {
        data: {
          Media: {
            ...media(variables.id, "Long Show", 123),
            format: "TV",
            description: null,
            seasonYear: null,
            streamingEpisodes: [],
          },
        },
      },
    });
  });
}
