import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import "~/index.css";
import { markdownTree } from "~/markdown/wordsHast";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatComparison, comparisonFrames } from "../bots/ChatComparison";
import { render } from "../../../test/render";
import { ChatMarkdownAssetImage, markdownImageCopy } from "./ChatMarkdownMedia";

// Every evaluation of the URL query is one mint: the first read, then one per refresh.
const assetQuery = vi.hoisted(() => ({ mints: 0 }));
vi.mock(import("~/state/assets"), async (original) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const createUrl = Atom.family((_key: string) =>
    Atom.make(() => {
      assetQuery.mints += 1;
      return AsyncResult.success({
        relativeUrl:
          "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        expiresAt: Number.MAX_SAFE_INTEGER,
      });
    }).pipe(Atom.keepAlive),
  );
  const actual = await original();
  return {
    ...actual,
    assetEnvironment: {
      ...actual.assetEnvironment,
      createUrl: (target: { readonly input: unknown }) => createUrl(JSON.stringify(target.input)),
    },
  };
});
vi.mock(import("~/state/session"), async (original) => {
  const { Option } = await import("effect");
  const { PrimaryConnectionTarget } = await import("@t3tools/client-runtime/connection");
  const { EnvironmentId } = await import("@t3tools/contracts");
  const target = new PrimaryConnectionTarget({
    environmentId: EnvironmentId.make("environment-1"),
    label: "Local",
    httpBaseUrl: "http://localhost:1",
    wsBaseUrl: "ws://localhost:1",
  });
  const prepared: PreparedConnection = {
    environmentId: target.environmentId,
    label: target.label,
    httpBaseUrl: target.httpBaseUrl,
    socketUrl: target.wsBaseUrl,
    httpAuthorization: null,
    target,
  };
  return {
    ...(await original()),
    usePreparedConnection: () => Option.some(prepared),
  };
});
vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));

describe("ChatMarkdownAssetImage", () => {
  it("does not re-mint an unchanged workspace image's URL on remount", async () => {
    assetQuery.mints = 0;
    const image = (
      <ChatMarkdownAssetImage
        environmentId={EnvironmentId.make("environment-1")}
        resource={{
          _tag: "workspace-file",
          threadId: ThreadId.make("thread-1"),
          path: "docs/diagram.png",
        }}
        alt="diagram"
        workspaceMutationId="mutation-1"
      />
    );

    {
      await using screen = await render(image);
      await expect.element(screen.getByRole("img", { name: "diagram" })).toBeInTheDocument();
    }
    // The first mount at a known revision re-mints the cached URL once.
    expect(assetQuery.mints).toBe(2);

    await using screen = await render(<ChatMarkdownAssetImage {...image.props} />);
    await expect.element(screen.getByRole("img", { name: "diagram" })).toBeInTheDocument();
    expect(assetQuery.mints).toBe(2);
  });
});

describe("markdownImageCopy", () => {
  it("copies an image whose path has a space as Markdown that is still that image", () => {
    // Raw HTML <img> and <picture> sources reach the copy with the space unencoded.
    const copied = markdownImageCopy("Shot", "/work/my shot.png", undefined);
    const [block] = markdownTree(copied).children;
    const images =
      block?.type === "element" && block.tagName === "p"
        ? block.children.filter((node) => node.type === "element" && node.tagName === "img")
        : [];
    expect(
      images.map((image) => image.type === "element" && decodeURI(String(image.properties.src))),
    ).toEqual(["/work/my shot.png"]);
  });
});

describe("a coding chat's comparison", () => {
  const pair = "![Before](frames/old.png)\n![After](/work/frames/new.png)";
  const cwd = "/work";
  it.each([
    "Example\n```md\n" + pair,
    "Example\n" + pair.replace("Before", "Example"),
    "Example\n" + pair.replace("frames/old.png", "https://example.com/old.png"),
    "Example\n" + pair.replace("frames/old.png", "../old.png"),
    "Example\n" + pair.replace("frames/old.png", "%2E%2E/old.png"),
    "Example\n" + pair.replace("frames/old.png", "/work/frames/new.png"),
    "Example\n" + pair.replace("new.png", "new.mp4"),
    "Example\n" + pair + "\nAnother note.",
  ])("leaves unsupported Markdown intact %s", (text) => {
    expect(comparisonFrames(text, cwd)).toBeUndefined();
  });

  it("shows After first and expands the selected image alongside the other revision", async () => {
    const comparison = comparisonFrames(
      "Fixed.\n\n" + pair.replace("new.png)", 'new.png "Captions fixed.")'),
      cwd,
    );
    if (!comparison) throw new Error("Missing frame pair");
    expect(comparison.text).toBe("Fixed.");
    const onImageExpand = vi.fn();
    const open = vi.fn();
    await using screen = await render(
      <div data-messenger="shell" style={{ width: 380 }}>
        <ChatComparison
          result={{
            title: "Cue · Frame",
            totals: { count: 2, additions: 7, deletions: 1 },
            checks: { status: "passed", count: 8 },
            open,
          }}
          comparison={comparison}
          threadRef={{
            environmentId: EnvironmentId.make("environment-1"),
            threadId: ThreadId.make("cue"),
          }}
          onImageExpand={onImageExpand}
        />
      </div>,
    );
    await expect
      .element(screen.getByRole("button", { name: "After", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await screen.getByRole("button", { name: "Preview After" }).click();
    const modal = page.getByRole("dialog", { name: "Cue · Frame" });
    await expect.element(modal.getByText("After · Captions fixed.")).toBeVisible();
    const image = modal.getByRole("button", { name: "Preview After" });
    await expect.element(image).toBeVisible();
    const scene = image.element().closest(".chat-comparison")!;
    expect(image.element().getBoundingClientRect().width).toBeCloseTo(
      scene.getBoundingClientRect().width,
      0,
    );
    expect(onImageExpand).not.toHaveBeenCalled();
    await modal.getByRole("button", { name: "Preview After" }).click();
    expect(onImageExpand).toHaveBeenCalledWith({
      index: 1,
      images: [
        expect.objectContaining({ name: "Before" }),
        expect.objectContaining({ name: "After" }),
      ],
    });
    await modal.getByRole("button", { name: "Before", exact: true }).click();
    await expect.element(modal.getByText("Before · old.png")).toBeVisible();
    await modal.getByRole("button", { name: "Preview Before" }).click();
    expect(onImageExpand).toHaveBeenLastCalledWith({ index: 0, images: expect.any(Array) });
    await modal.getByRole("button", { name: /Review changes.*8 passed/ }).click();
    expect(open).toHaveBeenCalledOnce();
    await expect.element(modal).not.toBeInTheDocument();
    await screen.rerender(
      <ChatComparison
        workspace
        comparison={comparison}
        result={{
          title: "Cue · Frame",
          totals: { count: 2, additions: 7, deletions: 1 },
          checks: null,
          open,
        }}
        threadRef={{
          environmentId: EnvironmentId.make("environment-1"),
          threadId: ThreadId.make("cue"),
        }}
        onImageExpand={onImageExpand}
      />,
    );
    await screen.getByRole("button", { name: "Compare frames" }).click();
    await expect.element(modal.getByText("After · Captions fixed.")).toBeVisible();
    await modal.getByRole("button", { name: /Review changes/ }).click();
    expect(open).toHaveBeenCalledTimes(2);
  });
});
