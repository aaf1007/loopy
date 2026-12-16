import GithubSlugger from "github-slugger";
import { marked, Renderer, type Tokens } from "marked";
import { render } from "pele";

export const repository = "https://github.com/aaf1007/loopy";

export const collections = [
  {
    directory: "user",
    label: "Guides",
    description: "Set up your workspace, run agents and review changes.",
  },
  {
    directory: "internals",
    label: "Engineering",
    description: "Explore the architecture and the decisions behind it.",
  },
  {
    directory: "operations",
    label: "Runbooks",
    description: "Develop locally, debug services and ship releases.",
  },
] as const;
export type Collection = (typeof collections)[number];

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function articleUrl(path: string): string {
  return path.replace("/", "-").replace(/\.md$/, ".html");
}

type Section = { title: string; id: string; depth: number; text: string };

export interface Article {
  collection: Collection;
  path: string;
  url: string;
  title: string;
  html: string;
  sections: Section[];
  linked: Set<string>;
  upstream: boolean;
}

function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function renderArticle(input: {
  collection: Collection;
  path: string;
  markdown: string;
  paths: ReadonlySet<string>;
}): Article {
  const { collection, path, markdown, paths } = input;
  if (!/^[\w.-]+\.md$/.test(path.slice(collection.directory.length + 1))) {
    throw new Error("Use letters, numbers, dots, dashes or underscores in article filenames.");
  }
  const linked = new Set<string>();
  const sections: Section[] = [];
  const slugs = new GithubSlugger();
  const base = new URL(`https://repository.invalid/docs/${path}`);
  const tokens = marked.lexer(markdown);
  const renderer = new Renderer();

  renderer.html = ({ text }) => escapeHtml(text);
  renderer.heading = ({ tokens, depth, text }) => {
    const title = plainText(text);
    const id = slugs.slug(title);
    sections.push({ title, id, depth, text: "" });
    return `<h${depth} id="${escapeHtml(id)}">${renderer.parser.parseInline(tokens)}</h${depth}>`;
  };
  renderer.link = (token: Tokens.Link) => {
    const target = new URL(token.href, base);
    if (!["https:", "http:", "mailto:"].includes(target.protocol)) {
      return renderer.parser.parseInline(token.tokens);
    }
    let href = target.href;
    if (target.origin === base.origin) {
      const relativePath = target.pathname.slice("/docs/".length);
      if (target.pathname === "/docs/README.md") {
        href = "index.html";
      } else if (target.pathname.startsWith("/docs/") && paths.has(relativePath)) {
        if (relativePath !== path) linked.add(relativePath);
        href = articleUrl(relativePath) + target.hash;
      } else {
        href = `${repository}/blob/main${target.pathname}${target.hash}`;
      }
    }
    return Renderer.prototype.link.call(renderer, { ...token, href });
  };
  renderer.image = (token) => {
    const target = new URL(token.href, base);
    const images = "/docs/internals/images/";
    if (target.origin !== base.origin || !target.pathname.startsWith(images)) {
      return escapeHtml(token.text);
    }
    return Renderer.prototype.image.call(renderer, {
      ...token,
      href: `images/${target.pathname.slice(images.length)}`,
    });
  };
  renderer.code = (token) => {
    if (token.lang !== "mermaid") return Renderer.prototype.code.call(renderer, token);
    return `<figure>${render(token.text).svg}<button type="button" data-expand>Expand diagram</button></figure>`;
  };
  const html = marked.parser(tokens, { renderer });
  // Index Markdown before highlighting or diagram layout can add text that isn't in the article.
  let sectionIndex = -1;
  for (const token of tokens) {
    if (token.type === "heading") {
      sectionIndex++;
    } else {
      const section = sections[sectionIndex];
      if (section && token.type !== "space" && token.type !== "def") {
        if (token.type === "table") {
          section.text +=
            token.rows
              .map((row: Tokens.TableCell[]) => row.map((cell) => plainText(cell.text)).join(" · "))
              .join(" ") + " ";
        } else if (token.type === "code") {
          if (token.lang !== "mermaid") section.text += plainText(token.text) + " ";
        } else {
          section.text += plainText(token.raw) + " ";
        }
      }
    }
  }
  const first = sections[0];
  if (!first?.title || first.depth !== 1 || sections.slice(1).some((s) => s.depth === 1)) {
    throw new Error("Use a single top-level title as the first heading.");
  }
  return {
    collection,
    path,
    url: articleUrl(path),
    title: first.title,
    sections,
    html,
    linked,
    upstream: /\bT3 Code\b/.test(markdown),
  };
}
