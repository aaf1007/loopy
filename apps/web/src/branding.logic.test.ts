import { describe, expect, it } from "vite-plus/test";

import { resolveWebAppStageLabel } from "./branding.logic";

describe("resolveWebAppStageLabel", () => {
  it("names a release build's own channel, so a Preview server's tab opens as Preview", () => {
    const label = (
      appVersion: string,
      hostedAppChannel: string | null = null,
      development = false,
    ) => resolveWebAppStageLabel({ hostedAppChannel, appVersion, development });

    expect(label("0.1.11-labs.20261229.1")).toBe("Labs");
    expect(label("0.1.11-preview.20261219.45")).toBe("Preview");
    expect(label("0.1.11-nightly.20261219.3")).toBe("Nightly");
    expect(label("0.3.0")).toBe("Beta");
    expect(label("0.3.0", null, true)).toBe("Dev");
    // The hosted app names the channel it is deployed to.
    expect(label("0.1.11-preview.20261219.45", "latest")).toBe("Latest");
  });
});
