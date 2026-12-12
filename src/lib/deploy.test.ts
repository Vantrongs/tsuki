import { expect, test } from "bun:test";

test("Webtor's generated private tracker key stays on a named volume", async () => {
  const path = new URL("../../deploy/docker-compose.yml", import.meta.url);
  const stack = Bun.YAML.parse(await Bun.file(path).text()) as {
    services: { webtor: { volumes: string[] } };
    volumes: Record<string, unknown>;
  };
  expect(stack.services.webtor.volumes).toContain("secrets:/etc/webtor/secrets");
  expect(stack.volumes).toHaveProperty("secrets");
});
