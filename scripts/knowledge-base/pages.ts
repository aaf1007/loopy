import { collections, escapeHtml, repository, type Article, type Collection } from "./article.ts";

const symbols = {
  user: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  internals: "m12 2 10 5-10 5L2 7z M2 12l10 5 10-5M2 17l10 5 10-5",
  operations: "M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3Z M6 9l3 3-3 3M12 15h5",
  search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM16 16l5 5",
  moon: "M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  external: "M5 19 19 5M6 5h13v13",
  copy: "M9 15H5q-2 0-2-2V5q0-2 2-2h8q2 0 2 2v4M11 9h8q2 0 2 2v8q0 2-2 2h-8q-2 0-2-2v-8q0-2 2-2Z",
  document: "M5 4q0-2 2-2h7l5 5v13q0 2-2 2H7q-2 0-2-2zM14 2v6h5M9 12h6m-6 4h4",
  menu: "M3 6h18M3 12h18M3 18h18",
};

function icon(name: keyof typeof symbols): string {
  return `<svg aria-hidden="true" class="icon ${name}" viewBox="0 0 24 24"><path d="${symbols[name]}"/></svg>`;
}

const featured = [
  "user/bots.md",
  "user/thread-sidebar.md",
  "internals/19_bots.md",
  "user/studio.md",
  "operations/06_loopy-release.md",
  "internals/01_architecture.md",
];

const search = `<dialog aria-label="Search knowledge base">
  <div class="search-field">${icon("search")}<input type="search" autocomplete="off" aria-label="Search articles" placeholder="Search articles and sections…" autofocus>
  <button type="button" data-close>Esc</button></div>
  <div class="filters" aria-label="Limit search to a collection">
    ${["All", ...collections.map((c) => c.label)].map((label) => `<button type="button" aria-pressed="${label === "All"}">${label}</button>`).join("")}
  </div>
  <p class="status" aria-live="polite"></p><div class="results"></div>
</dialog>`;

function page(title: string, body: string, current?: Collection): string {
  const links = [{ label: "Home", directory: "index" }, ...collections]
    .map(
      ({ label, directory }) =>
        `<a href="${directory}.html" ${directory === (current?.directory ?? "index") ? 'aria-current="page"' : ""}>${label}</a>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · Loopy</title>
<meta name="robots" content="noindex,nofollow">
<link rel="icon" href="loopy.png">
<script>try{document.documentElement.dataset.theme=localStorage.getItem("loopy-docs-theme")||"auto"}catch{}</script>
<link rel="stylesheet" href="styles.css"><script defer src="browser.js"></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header><div class="wrap toolbar">
<a class="brand" href="index.html"><img src="loopy.png" width="31" height="31" alt="">Loopy</a>
<nav id="navigation" aria-label="Collections">${links}</nav>
<div class="tools">
<button type="button" class="quick-search" aria-label="Search the knowledge base" data-search>${icon("search")}<span>Search</span><kbd>⌘ K</kbd></button>
<a class="github" href="${repository}">GitHub ${icon("external")}</a>
<button type="button" class="theme" aria-label="Switch color theme">${icon("moon")}${icon("sun")}</button>
<button type="button" class="navigation" aria-label="Toggle navigation" aria-controls="navigation" aria-expanded="false">${icon("menu")}</button>
</div></div></header>
<main id="main">${body}</main>${search}
<footer class="wrap"><a href="index.html">Loopy Knowledge Base</a><a href="${repository}/tree/main/docs">Documentation on GitHub ${icon("external")}</a></footer>
</body></html>`;
}

function list(articles: readonly Article[]): string {
  return `<ul class="articles">${articles
    .map(
      (a) => `<li>
    <a href="${a.url}">${icon("document")}<span>${escapeHtml(a.title)}</span>
    ${a.path === "internals/19_bots.md" || a.path === "user/bots.md" ? '<small class="design">Preview</small>' : ""}
    <small class="category">${a.collection.label}</small>${icon("arrow")}</a>
  </li>`,
    )
    .join("")}</ul>`;
}

function home(articles: Article[]): string {
  const cards = collections
    .map(
      ({ directory, label, description }) => `<a href="${directory}.html">
    <div><span class="tile ${directory}">${icon(directory)}</span><small>${articles.filter((a) => a.collection.directory === directory).length} articles</small></div>
    <h3>${label} ${icon("arrow")}</h3><p>${description}</p>
  </a>`,
    )
    .join("");
  const picks = featured.flatMap((path) => articles.filter((article) => article.path === path));
  return page(
    "Knowledge base",
    `
  <section class="hero">
    <div class="wrap">
      <div class="scene" aria-hidden="true"><img src="otter.webp" alt="" width="480" height="328"></div>
      <div class="intro">
        <h1>Knowledge base</h1>
        <p>Guides, design decisions and runbooks for Loopy.</p>
        <button class="search-box" type="button" data-search>${icon("search")} Search the knowledge base… <kbd>⌘ K</kbd></button>
        <div class="queries">Try ${["Bot memory", "Worktrees", "MCP"].map((q) => `<button type="button" data-search="${q}">${q}</button>`).join("")}</div>
      </div>
    </div>
  </section>
  <div class="wrap overview">
    <h2>Browse by collection</h2>
    <div class="collections">${cards}</div>
    <h2>Featured articles</h2>
    ${list(picks)}
  </div>`,
  );
}

function collectionPage(collection: Collection, articles: Article[]): string {
  return page(
    collection.label,
    `<div class="wrap directory">
    <div class="crumbs"><a href="index.html">Knowledge base</a> / ${collection.label}</div>
    <h1>${collection.label}</h1>
    <p>${collection.description} ${collection.directory === "user" ? "Some guides describe upstream T3 Code. Check the product name before using install or update instructions." : ""}</p>
    ${list(articles)}
  </div>`,
    collection,
  );
}

function articlePage(article: Article, siblings: Article[], articles: Article[]): string {
  const { collection, title, url, html, path, sections } = article;
  const toc = sections
    .filter((s) => s.depth === 2)
    .map((s) => `<a href="#${escapeHtml(s.id)}">${escapeHtml(s.title)}</a>`)
    .join("");
  const references = articles.filter((a) => a.linked.has(path));
  const sidebar = siblings
    .map(
      (a) =>
        `<a href="${a.url}" ${a.url === url ? 'aria-current="page"' : ""}>${escapeHtml(a.title)}</a>`,
    )
    .join("");
  return page(
    title,
    `<div class="reader">
    <nav class="sidebar" aria-label="${collection.label}"><a class="label" href="${collection.directory}.html">${icon(collection.directory)} ${collection.label}</a>${sidebar}</nav>
    <div class="document">
      <div class="crumbs"><a href="index.html">Knowledge base</a> / <a href="${collection.directory}.html">${collection.label}</a>
        <button type="button" data-copy aria-label="Copy link">${icon("copy")} <span>Copy link</span></button>
      </div>
      ${article.upstream ? '<p class="notice">This article references upstream T3 Code. Commands and availability may differ in Loopy.</p>' : ""}
      ${toc ? `<details class="compact"><summary>On this page</summary>${toc}</details>` : ""}
      <article>${html}</article>
      ${references.length ? `<section class="references"><h2>Linked from</h2>${list(references)}</section>` : ""}
    </div>
    <nav class="outline" aria-label="Sections">${toc ? `<div class="label">On this page</div>${toc}` : ""}</nav>
  </div>`,
    collection,
  );
}

export function pages(articles: Article[]): Map<string, string> {
  const output = new Map([["index.html", home(articles)]]);
  for (const collection of collections) {
    const entries = articles.filter((a) => a.collection.directory === collection.directory);
    if (collection.directory === "user")
      entries.sort((a, b) => a.title.localeCompare(b.title, "en"));
    output.set(`${collection.directory}.html`, collectionPage(collection, entries));
    for (const article of entries) output.set(article.url, articlePage(article, entries, articles));
  }
  return output;
}
