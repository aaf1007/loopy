import { codeToTokens, isSupportedLanguage } from "@pierre/highlights";
import dark from "@pierre/highlights/themes/pierre-dark";
import light from "@pierre/highlights/themes/pierre-light";

function tokenize(code: string, language: string) {
  const lang = language.toLowerCase();
  if (!isSupportedLanguage(lang) || lang === "ansi") return null;
  try {
    return codeToTokens(code, { lang, themes: { dark, light }, defaultColor: "dark" }).tokens;
  } catch {
    return null;
  }
}

export default function Highlight({ code, language }: { code: string; language: string }) {
  const tokens = tokenize(code, language);
  if (!tokens) return <>{code}</>;
  return (
    <>
      {tokens.flatMap((row, line) => [
        line > 0 ? "\n" : null,
        ...row.map((token) => (
          <span key={token.offset} style={token.htmlStyle}>
            {token.content}
          </span>
        )),
      ])}
    </>
  );
}
