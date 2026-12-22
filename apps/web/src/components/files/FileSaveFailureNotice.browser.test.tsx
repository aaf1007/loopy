import {
  EnvironmentId,
  ProjectWriteFileError,
  type AuthSessionState,
  type ProjectReadFileResult,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import appCss from "~/index.css?inline";

const server = vi.hoisted(() => ({
  contents: "",
  readable: true,
  writable: true,
  writes: [] as string[],
}));
const revisionOf = (contents: string) => `revision of ${contents}`;

// A host holding one file, which refuses a save made against an older version.
vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async (
    _registry: unknown,
    _command: unknown,
    { input }: { input: { contents?: string; expectedRevision?: string } },
  ) => {
    if (input.contents === undefined) {
      return server.readable
        ? AsyncResult.success({
            relativePath: "notes.txt",
            contents: server.contents,
            revision: revisionOf(server.contents),
            byteLength: server.contents.length,
            truncated: false,
          } satisfies ProjectReadFileResult)
        : AsyncResult.failure(Cause.fail(new Error("offline")));
    }
    const changed =
      input.expectedRevision !== undefined &&
      input.expectedRevision !== revisionOf(server.contents);
    if (changed || !server.writable) {
      return AsyncResult.failure(
        Cause.fail(
          new ProjectWriteFileError({
            cwd: "/workspace",
            relativePath: "notes.txt",
            failure: changed ? "file_changed" : "operation_failed",
          }),
        ),
      );
    }
    server.contents = input.contents;
    server.writes.push(input.contents);
    return AsyncResult.success({
      relativePath: "notes.txt",
      revision: revisionOf(server.contents),
    });
  }) as never,
}));
vi.mock(import("~/state/session"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const signedOut = Atom.make(AsyncResult.initial<AuthSessionState>());
  return {
    ...actual,
    environmentSession: { ...actual.environmentSession, sessionStateAtom: () => signedOut },
    readEnvironmentScope: () => true,
  };
});
vi.mock(import("../DiffWorkerPoolProvider"), () => ({
  DiffWorkerPoolProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { FileSaveFailureNotice } from "./FileSaveFailureNotice";
import {
  changeFileSaveSession,
  flushFileSaveSession,
  resolveFileSaveFailure,
  useFileSaveSession,
} from "./fileSaveSessions";
import {
  clearProjectFileQueryData,
  getUnsavedProjectFileQueryData,
  setProjectFileQueryData,
} from "./projectFilesQueryState";

const target = {
  environmentId: EnvironmentId.make("file-save-failure-notice"),
  cwd: "/workspace",
  relativePath: "notes.txt",
};
const onPendingChange = vi.fn();
const unsaved = () =>
  getUnsavedProjectFileQueryData(target.environmentId, target.cwd, target.relativePath)?.contents;

function FilesPanel({ revision }: { readonly revision: string }) {
  useFileSaveSession({ ...target, revision }, onPendingChange);
  return <FileSaveFailureNotice target={target} wordWrap />;
}

function files(opened: string) {
  return (
    <AppAtomRegistryProvider>
      <FilesPanel revision={revisionOf(opened)} />
    </AppAtomRegistryProvider>
  );
}

/** One typed edit in a file that was opened at `opened`, saved without waiting for the debounce. */
async function type(contents: string, opened: string) {
  await act(async () => {
    setProjectFileQueryData(
      target.environmentId,
      target.cwd,
      target.relativePath,
      contents,
      revisionOf(opened),
    );
    changeFileSaveSession(target, contents);
    flushFileSaveSession(target);
  });
}

function setup(contents: string) {
  Object.assign(server, { contents, readable: true, writable: true, writes: [] });
  // Without its styles the dialog's backdrop covers its buttons.
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  return {
    [Symbol.dispose]() {
      style.remove();
      resolveFileSaveFailure(target, "reload");
      clearProjectFileQueryData(target.environmentId, target.cwd, target.relativePath);
    },
  };
}

describe("a file that changed on disk while it was open in Files", () => {
  it("keeps the disk version and pauses saving until the user chooses", async () => {
    using _file = setup("opened");
    await using screen = await render(files("opened"));
    await type("mine", "opened");
    expect(server.contents).toBe("mine");
    expect(screen.container.textContent).toBe("");

    server.contents = "the agent's";
    await type("mine again", "opened");
    await expect.element(screen.getByRole("alert")).toMatchTextContent(/Autosave paused/);
    await type("mine, longer", "opened");
    expect(server.contents).toBe("the agent's");

    await screen.getByRole("button", { name: "Compare changes" }).click();
    await expect.element(page.getByRole("dialog")).toMatchTextContent(/Disk vs\. your draft/);
    await page.getByRole("button", { name: "Keep mine" }).click();
    await vi.waitFor(() => expect(server.contents).toBe("mine, longer"));
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  });

  it("drops the draft when the user takes the disk version", async () => {
    using _file = setup("opened");
    await using screen = await render(files("opened"));
    server.contents = "the agent's";
    await type("mine", "opened");

    await screen.getByRole("button", { name: "Compare changes" }).click();
    await page.getByRole("button", { name: "Reload from disk" }).click();

    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
    expect(unsaved()).toBeUndefined();
    expect(server.writes).toEqual([]);
    expect(onPendingChange).toHaveBeenLastCalledWith("notes.txt", false);
  });

  it("does not save a resumed draft over a version written while the file was closed", async () => {
    using _file = setup("opened");
    server.writable = false;
    {
      await using _screen = await render(files("opened"));
      await type("mine", "opened");
    }
    server.writable = true;
    server.contents = "the agent's";

    await using screen = await render(files("the agent's"));
    await act(async () => flushFileSaveSession(target));

    await expect.element(screen.getByRole("alert")).toMatchTextContent(/Autosave paused/);
    expect(server.contents).toBe("the agent's");
    expect(unsaved()).toBe("mine");
  });

  it("lets a draft go when neither saving nor comparing works", async () => {
    using _file = setup("opened");
    await using screen = await render(files("opened"));
    server.contents = "the agent's";
    server.readable = false;
    await type("mine", "opened");
    await screen.getByRole("button", { name: "Compare changes" }).click();
    await expect.element(screen.getByRole("alert")).toMatchTextContent(/Could not read the file\./);

    await screen.getByRole("button", { name: "Reload from disk" }).click();
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
    expect(unsaved()).toBeUndefined();
  });
});

it("offers another try after a save fails for any other reason", async () => {
  using _file = setup("opened");
  await using screen = await render(files("opened"));
  server.writable = false;
  await type("mine", "opened");
  await expect.element(screen.getByRole("alert")).toMatchTextContent(/Could not save file\./);

  server.writable = true;
  await screen.getByRole("button", { name: "Retry" }).click();
  await vi.waitFor(() => expect(server.contents).toBe("mine"));
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});
