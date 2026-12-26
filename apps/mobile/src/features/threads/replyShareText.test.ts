import { expect, it } from "vite-plus/test";

import { replyShareText } from "./replyShareText";

it("shares a reply as it reads on screen, without directives or links only the app opens", () => {
  expect(
    replyShareText(
      [
        'Created :codex-file-citation{path="outputs/report.xlsx" purpose="output"}.',
        "See [Fix the build](t3-thread://v2/env-1/thread-1) and [the docs](https://example.com).",
        ':codex-followup[Prepare print version]{prompt="Prepare the document for printing."}',
      ].join("\n\n"),
    ),
  ).toBe(
    [
      "Created [report.xlsx](<outputs/report.xlsx>).",
      "See Fix the build and [the docs](https://example.com).",
      "Prepare print version",
    ].join("\n\n"),
  );
});
