import { describe, expect, it } from "vite-plus/test";

import { restoreLineEndings, toEditorText, undoSmartPunctuation } from "./fileEditText";

const roundTrip = (contents: string, edit: (text: string) => string = (text) => text) =>
  restoreLineEndings(contents, edit(toEditorText(contents)));

describe("line endings", () => {
  it.each([
    "",
    "a",
    "a\n",
    "a\nb",
    "a\r\nb\r\n",
    "a\r\nb",
    "a\rb\r",
    "a\nb\r\nc\r\n\r\nd\n",
    "\r\n",
  ])("returns %j unchanged when nothing was edited", (contents) => {
    expect(roundTrip(contents)).toBe(contents);
  });

  it("gives new lines the file's own ending", () => {
    expect(roundTrip("a\r\nb\r\n", (text) => text.replace("a", "a\nnew"))).toBe(
      "a\r\nnew\r\nb\r\n",
    );
    expect(roundTrip("a\r\nb\r\n", (text) => text.replace("a", "a\r\npasted"))).toBe(
      "a\r\npasted\r\nb\r\n",
    );
  });

  it("changes only the edited lines of a file that mixes endings", () => {
    expect(
      roundTrip("one\ntwo\r\nthree\nfour\r\nfive\r\nsix", (text) =>
        text.replace("one", "ONE").replace("three\n", "").replace("five", "five\nnew"),
      ),
    ).toBe("ONE\ntwo\r\nfour\r\nfive\r\nnew\r\nsix");
  });

  it("adds or removes a final newline only when the person did", () => {
    expect(roundTrip("a\r\nb\r\n", (text) => text.slice(0, -1))).toBe("a\r\nb");
    expect(roundTrip("a\r\nb", (text) => `${text}\n`)).toBe("a\r\nb\r\n");
  });
});

describe("smart punctuation", () => {
  it.each([
    ["a curly double quote", "x = ", "x = “", 'x = "'],
    ["a curly closing quote before existing text", 'f("a)', 'f("a”)', 'f("a")'],
    ["an apostrophe", "don", "don’", "don'"],
    ["two hyphens joined into a dash", "npm run -", "npm run —", "npm run --"],
    ["three hyphens joined into a dash", "--", "—", "---"],
    ["a key typed before the quote was corrected", 'x = "', "x = “a", 'x = "a'],
    ["a key typed before the dash was corrected", "x --", "x —a", "x --a"],
  ])("puts back %s", (_, previous, next, expected) => {
    expect(undoSmartPunctuation(previous, next)).toBe(expected);
  });

  it.each([
    ["pasted prose", "say ", "say “hello” — now"],
    ["a dash typed on purpose", "a ", "a —"],
    ["an ordinary key", "a “b”", "a “b”c"],
    ["a deletion", "“ab”", "“b”"],
  ])("leaves %s alone", (_, previous, next) => {
    expect(undoSmartPunctuation(previous, next)).toBe(next);
  });
});
