import { t } from "../strings";
import {
  Suspense,
  lazy,
  memo,
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import remarkRehype from "remark-rehype";
import { remarkKeepWindowsPaths } from "@t3tools/shared/markdownWindowsPaths";
import { inlineCodeFilePathCandidate, parseMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import {
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  splitMarkdown,
  withMarkdownDefinitions,
} from "@t3tools/shared/markdownChunks";
import { Check, Copy, FileText } from "lucide-react";

export const OpenFile = createContext<(href: string) => void>(() => {});
const InLink = createContext(false);

export function FileLink({ href, children }: { href: string; children: ReactNode }) {
  const open = useContext(OpenFile);
  return (
    <button className="file-link" aria-description={href} onClick={() => open(href)}>
      <FileText size={13} aria-hidden />
      {children}
    </button>
  );
}

const Highlight = lazy(() =>
  import("./highlight").catch(() => ({ default: ({ code }: { code: string }) => <>{code}</> })),
);

export const CodeBlock = memo(function CodeBlock({
  code,
  language,
}: {
  code: string;
  language: string;
}) {
  const [label, setLabel] = useState(t("Copy"));
  const reset = useRef<number | undefined>(undefined);
  // Clear pending clipboard feedback when the code block leaves the webview.
  useEffect(() => () => clearTimeout(reset.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setLabel(t("Copied"));
    } catch {
      setLabel(t("Copy failed"));
    }
    clearTimeout(reset.current);
    reset.current = window.setTimeout(() => setLabel(t("Copy")), 1800);
  }
  return (
    <div className="code-block">
      <div className="code-bar">
        <span>{language || "text"}</span>
        <button onClick={copy} aria-label={t("Copy code")}>
          {label === t("Copied") ? <Check size={13} /> : <Copy size={13} />}
          <span aria-live="polite">{label}</span>
        </button>
      </div>
      <pre>
        <code>
          {language && code.length <= 32000 ? (
            <Suspense fallback={code}>
              <Highlight code={code} language={language} />
            </Suspense>
          ) : (
            code
          )}
        </code>
      </pre>
    </div>
  );
});

function InlineCode({ children }: { children?: ReactNode }) {
  const insideLink = useContext(InLink);
  const href =
    !insideLink && typeof children === "string" ? inlineCodeFilePathCandidate(children) : null;
  return href && parseMarkdownFileLink(href) ? (
    <FileLink href={href}>{children}</FileLink>
  ) : (
    <code>{children}</code>
  );
}

const components: Partial<Components> = {
  a({ href, children }) {
    const content = <InLink.Provider value>{children}</InLink.Provider>;
    if (href && parseMarkdownFileLink(href)) return <FileLink href={href}>{content}</FileLink>;
    if (href && /^https?:\/\//i.test(href))
      return (
        <a href={href} aria-description={href} rel="noopener noreferrer">
          {content}
        </a>
      );
    return <>{children}</>;
  },
  img({ alt }) {
    return <>{alt || t("Image")}</>;
  },
  code: InlineCode,
  pre({ node }) {
    const code = node?.children[0];
    if (code?.type !== "element") return null;
    const text = code.children[0];
    const classes = code.properties.className;
    const language = Array.isArray(classes)
      ? String(classes[0] ?? "").replace(/^language-/, "")
      : "";
    return (
      <CodeBlock
        language={language}
        code={text?.type === "text" ? text.value.replace(/\n$/, "") : ""}
      />
    );
  },
  table({ children }) {
    return (
      <div className="table-scroll">
        <table>{children}</table>
      </div>
    );
  },
};

// Raw HTML is never enabled. Only the link component can route a file to the extension host.
const parser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkKeepWindowsPaths)
  .use(remarkBreaks)
  .use(remarkRehype, {
    handlers: { html: (_state, node) => ({ type: "text", value: node.value }) },
  })
  .freeze();
const Chunk = memo(function Chunk({ text }: { text: string }) {
  if (text.length <= LARGE_MARKDOWN_CHUNK_MAX_CHARS) {
    try {
      const tree = parser.runSync(parser.parse(text));
      return toJsxRuntime(tree, { Fragment, jsx, jsxs, components, passNode: true });
    } catch {
      // Preserve the transcript even when deeply nested Markdown exceeds the parser's limits.
    }
  }
  return <div className="plain-text">{text}</div>;
});
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const { chunks, definitions } = splitMarkdown(text);
  const blocks = [];
  let line = 0;
  for (const chunk of chunks) {
    const source =
      chunks.length === 1 ? chunk.text : withMarkdownDefinitions(chunk.text, definitions);
    blocks.push(<Chunk key={line} text={source} />);
    line += chunk.lines;
  }
  return <article className="markdown">{blocks}</article>;
});
