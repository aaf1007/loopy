import { assert, it } from "@effect/vitest";

import { collections, renderArticle } from "./article.ts";

const render = (markdown: string) =>
  renderArticle({
    collection: collections[1],
    path: "internals/bots.md",
    markdown,
    paths: new Set(["internals/bots.md", "user/threads.md"]),
  });

it("keeps links between articles offline and derives backlinks without counting self links", () => {
  const article = render(`# Bot guide
[Other](../user/threads.md#new-chat) [Other](../user/threads.md)
[This page](#rules) [Handler](../../apps/server/src/ws.ts)
## Rules
One`);
  assert.deepStrictEqual([...article.linked], ["user/threads.md"]);
  assert.include(article.html, 'href="user-threads.html#new-chat"');
  assert.include(article.html, 'href="internals-bots.html#rules"');
  assert.include(
    article.html,
    'href="https://github.com/aaf1007/loopy/blob/main/apps/server/src/ws.ts"',
  );
});

it("uses the rendered heading IDs for search, including repeated headings and tables", () => {
  const article = render(`# Bot guide
## **Memory** scope
Project preference
## Memory scope
| How | Where |
| --- | --- |
| Manual | Saved notes |
\n\`\`\`sh
# A comment
\`\`\``);
  assert.deepStrictEqual(
    article.sections.map((section) => section.id),
    ["bot-guide", "memory-scope", "memory-scope-1"],
  );
  assert.include(article.html, 'id="memory-scope-1"');
  assert.include(article.sections[2]?.text ?? "", "Manual · Saved notes");
  assert.notInclude(article.sections[2]?.text ?? "", "Project preference");
});

it("rejects articles without a unique title before they can break search", () => {
  for (const markdown of ["No heading", "## Subheading", "# Title\n# Second title"]) {
    assert.throws(() => render(markdown), /single top-level title/);
  }
});

it("treats raw markup and executable links as inert documentation", () => {
  const article = render(`# Example
<script>alert(1)</script>

[Example](javascript:alert(1))
![Tracker](https://example.com/image.png)`);
  assert.notInclude(article.html, "<script");
  assert.notInclude(article.html, "javascript:");
  assert.notInclude(article.html, "<img");
});
