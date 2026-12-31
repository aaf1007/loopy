import { turnDiffSections } from "@t3tools/client-runtime/state/thread-repositories";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { WorkspacePatch } from "./WorkspacePatch";

const patch = [
  "diff --git a/caption.ts b/caption.ts",
  "--- a/caption.ts",
  "+++ b/caption.ts",
  "@@ -22,2 +22,2 @@",
  "-return tracks;",
  "+return tracks.filter(visible);",
  " }",
  "",
].join("\n");

it("keeps paths, line numbers and folded files distinct across tracked folders", async () => {
  const sections = turnDiffSections({ diff: patch }, "Cue");
  const open = vi.fn();
  await using screen = await render(
    <WorkspacePatch
      count={2}
      sections={[...sections, { ...sections[0]!, relativePath: "player", key: "player" }]}
      open={open}
    />,
  );
  const file = page.getByText("player/caption.ts", { exact: true });
  const line = document.querySelector("[data-change=delete]")!;
  expect(Array.from(line.children, (x) => x.textContent)).toEqual(["22", "", "− return tracks;"]);
  expect(Array.from(line.nextElementSibling!.children, (x) => x.textContent)).toEqual([
    "",
    "22",
    "+ return tracks.filter(visible);",
  ]);
  await file.click();
  await expect.element(page.getByText("+ return tracks.filter(visible);").first()).toBeVisible();
  await expect.element(page.getByText("+ return tracks.filter(visible);").last()).not.toBeVisible();
  await page.getByRole("button", { name: "Open diff" }).click();
  expect(open).toHaveBeenCalledOnce();
  await screen.rerender(
    <WorkspacePatch
      count={1}
      sections={[{ ...sections[0]!, diff: "x".repeat(512001) }]}
      open={open}
    />,
  );
  await page.getByRole("button", { name: /Partial diff preview.*Open diff/ }).click();
  expect(open).toHaveBeenCalledTimes(2);
  expect(document.querySelector(".workspace-patch")).toBeNull();
});
