import { expect, it } from "@effect/vitest";
import { practiceReport } from "./TestReport.ts";

const node =
  "# tests 2\n# suites 1\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 29.2";
const vitest =
  "Tests  \u001b[32m2 passed\u001b[0m (2)\n  Start at  19:20:00\n  Duration  1.12s (tests 98ms)\n";
const pytest = "=== 2 passed in 0.02s ===";

it.each([
  ["node --test ./title.test.js", node, "Node.js"],
  ["/bin/zsh -lc 'pnpm exec vitest run src/titles.test.ts'", vitest, "Vitest"],
  ["vp test run src/pages", vitest, "Vitest"],
  ["npx vitest", vitest, "Vitest"],
  ['bash -c "python3 -m pytest -q"', pytest, "pytest"],
  ["uv run pytest", pytest, "pytest"],
])("extracts just a runner and count from %s", (input, output, runner) => {
  expect(practiceReport(input, output)).toEqual({ runner, tests: 2 });
});

it.each([
  ["echo pytest", pytest],
  ["pytest && pytest", pytest],
  ["pytest\ncat example", pytest],
  ["pytest || true", pytest],
  ["python -m pytest --collect-only", pytest],
  ["node --test > log", node],
  ["node --test --eval=example", node],
  ["node --test $(cat file)", node],
  ["node --test", pytest],
  ["vitest run", vitest.replace("2 passed", "1 passed")],
  ["vp test run --dry-run", vitest],
  ["pnpm test", vitest],
  ["npx vitest --watch", vitest],
])("requires a direct command with a matching report for %s", (input, output) => {
  expect(practiceReport(input, output)).toBeUndefined();
});
