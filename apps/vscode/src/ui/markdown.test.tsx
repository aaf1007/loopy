import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import { Markdown } from "./markdown";
import Highlight from "./highlight";

it("renders transcript formatting, code controls and editor links instead of raw Markdown", () => {
  const html = renderToStaticMarkup(
    <Markdown
      text={[
        "### Try it locally",
        "",
        "**All tests passed** using `Depends`.",
        "",
        "- [Design and diagrams](/Users/dev/app/docs/setup.md#L3)",
        "- `src/main.ts:3`",
        "",
        "```bash",
        "pnpm auth:start",
        "pnpm dev:auth",
        "```",
      ].join("\n")}
    />,
  );
  expect(html).toContain("<h3>Try it locally</h3>");
  expect(html).toContain("<strong>All tests passed</strong>");
  expect(html).toContain("<code>Depends</code>");
  expect(html).toContain("<ul>");
  expect(html.match(/class="file-link"/g)).toHaveLength(2);
  expect(html).toContain('aria-label="Copy code"');
  expect(html).toContain("pnpm auth:start\npnpm dev:auth");
  expect(html).not.toContain("```");
});

it("does not execute markup, load remote images or pass command links to VS Code", () => {
  const html = renderToStaticMarkup(
    <Markdown
      text={
        "[unsafe](command:example) [other](javascript:example) ![text](https://example.org/image.png)\n\n<script>alert(1)</script>\n\n[docs](https://example.org)"
      }
    />,
  );
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toMatch(/<script|<img|command:|javascript:|file-link/);
  expect(html).toContain('href="https://example.org"');
});

it("preserves blank lines and literal markup in syntax-highlighted snippets", () => {
  const code = 'const a = 1;\n\nconst b = "<div>";';
  const html = renderToStaticMarkup(<Highlight code={code} language="ts" />);
  expect(html).toContain("<span");
  expect(html.replaceAll(/<[^>]+>/g, "")).toBe(
    "const a = 1;\n\nconst b = &quot;&lt;div&gt;&quot;;",
  );
  expect(renderToStaticMarkup(<Highlight code="x < y" language="unknown-syntax" />)).toBe(
    "x &lt; y",
  );
});
