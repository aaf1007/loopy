import * as NodeUtil from "node:util";

// Only retain complete runner summaries. A zero exit alone tells us nothing about case counts.
export function passingTestReport(output: string) {
  const tail = output.slice(-2048);
  if (!tail.includes("pass")) return undefined;
  const lines = NodeUtil.stripVTControlCharacters(tail).trimEnd().split(/\r?\n/);
  const report = lines.slice(-8).join("\n");
  const node = report.match(
    /^(?:#|ℹ) tests ([1-9]\d{0,7})\n(?:#|ℹ) suites \d+\n(?:#|ℹ) pass \1\n(?:#|ℹ) fail 0\n(?:#|ℹ) cancelled 0\n(?:#|ℹ) skipped 0\n(?:#|ℹ) todo 0\n(?:#|ℹ) duration_ms \d+(?:\.\d+)?$/,
  );
  if (node) return { runner: "Node.js" as const, tests: Number(node[1]) };
  const vitest = lines
    .slice(-3)
    .join("\n")
    .match(
      /^\s*Tests\s+([1-9]\d{0,7}) passed \(\1\)\n\s*Start at\s+\d\d:\d\d:\d\d\n\s*Duration\s+\d+(?:\.\d+)?m?s\b[^\n]*$/,
    );
  if (vitest) return { runner: "Vitest" as const, tests: Number(vitest[1]) };
  const pytest = lines
    .at(-1)
    ?.trim()
    .match(/^(?:=+ )?([1-9]\d{0,7}) passed in \d+(?:\.\d+)?s(?: =+)?$/);
  return pytest ? { runner: "pytest" as const, tests: Number(pytest[1]) } : undefined;
}

const runners = {
  "Node.js": /^node --test(?: |$)/,
  Vitest: /^(?:vp test run|(?:(?:pnpm(?: exec)?|yarn|bunx|npx) )?vitest(?: run)?)(?: |$)/,
  pytest: /^(?:(?:uv run|python3? -m) )?pytest(?: |$)/,
};

// Discard command text and paths. Only a direct invocation that agrees with the
// runner's own summary can contribute to a suggested project procedure.
export function practiceReport(input: string, output: string) {
  const args = input.trim().match(/^(?:\/bin\/)?(?:ba|z)?sh -l?c (['"])([^\n]+)\1$/)?.[2] ?? input;
  if (args.length > 1024 || /[^\w./@ :+,=-]/.test(args)) return;
  const report = passingTestReport(output);
  if (!report) return;
  const invocation = args.match(runners[report.runner]);
  if (!invocation) return;
  const flags = args
    .slice(invocation[0].length)
    .split(" ")
    .filter((arg) => arg.startsWith("-"));
  if (flags.every((arg) => ["--run", "--no-color", "-q", "-v"].includes(arg))) return report;
}
