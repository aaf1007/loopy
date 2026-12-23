import { expect, it } from "vite-plus/test";

import { reviewFileViewerPath } from "./reviewFilePath";

it.each([
  ["in the thread's folder", "/repo", "/repo", "src/a.ts", "src/a.ts"],
  ["below a thread folder inside the repository", "/repo/web", "/repo", "web/src/a.ts", "src/a.ts"],
  ["elsewhere in the repository", "/repo/web", "/repo", "api/a.ts", "/repo/api/a.ts"],
  ["in a sibling repository", "/work/app", "/work/app", "../shared/a.ts", "/work/shared/a.ts"],
  ["on Windows", "C:\\repo\\web", "C:/repo", "web/src/a.ts", "src/a.ts"],
])("opens a file %s", (_where, cwd, root, path, expected) => {
  expect(reviewFileViewerPath({ cwd, root, path })).toBe(expected);
});
