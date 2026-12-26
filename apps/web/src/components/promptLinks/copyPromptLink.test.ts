import { parseNewThreadLink } from "@t3tools/shared/promptLinks";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { promptLinkFor } from "./copyPromptLink";

describe("promptLinkFor", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("offers no prompt link when the build names no hosted app", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "");
    expect(promptLinkFor("Fix the login flow")).toBeNull();
  });

  it("links through the build's hosted app", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.example");
    expect(promptLinkFor("Fix the login flow")).toBe(
      "https://preview.example/new?prompt=Fix+the+login+flow",
    );
  });

  it("offers no link for a prompt of only hidden characters, which the receiver rejects", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.example");
    expect(promptLinkFor("\u200B")).toBeNull();
    expect(promptLinkFor(" \u200B\u2060 ")).toBeNull();
  });

  it("still offers a link for visible text mixed with hidden characters", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.example");
    const mixed = promptLinkFor("Fix\u200B the bug");
    expect(parseNewThreadLink(new URL(mixed!).search)).toMatchObject({
      ok: true,
      value: { prompt: { text: "Fix the bug", hiddenCharacters: 1 } },
    });
  });
});
