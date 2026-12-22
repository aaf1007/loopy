import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import type { RpcSession } from "@t3tools/client-runtime/rpc";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type AuthEnvironmentScope,
  type AuthSessionState,
  EnvironmentId,
  type OrchestrationMessageContext,
  type ProjectReadFileInput,
  ProjectReadFileError,
  ProjectWriteFileError,
  type ProjectWriteFileInput,
  type ReviewDiffPreviewResult,
  WS_METHODS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as NodeModule from "node:module";
import type { ComponentProps, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { AlertButton, TextInputProps } from "react-native";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({
  layer: undefined as unknown,
  sessions: undefined as unknown,
  input: undefined as unknown,
  surface: undefined as unknown,
  dialog: null as { title: string; buttons: ReadonlyArray<unknown> } | null,
  draft: { text: "" } as { text: string; context?: OrchestrationMessageContext },
}));

vi.mock("@react-navigation/native", async () => {
  const { createRequire } = await import("node:module");
  const requireNavigation = createRequire(
    createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
  );
  return requireNavigation("@react-navigation/core");
});
vi.mock("react-native", () => {
  const Slot = (props: { readonly children?: ReactNode }) => <div>{props.children}</div>;
  return {
    View: Slot,
    Text: Slot,
    Platform: { OS: "ios" },
    TextInput: (props: TextInputProps) => {
      fixture.input = props;
      return (
        <textarea
          readOnly={props.editable === false}
          value={props.value ?? ""}
          onChange={(event) => props.onChangeText?.(event.target.value)}
        />
      );
    },
  };
});
vi.mock("react-native-svg", () => ({ default: () => null }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: (props: { readonly children?: ReactNode }) => props.children,
}));
vi.mock("../../connection/runtime", () => ({
  connectionAtomRuntime: Atom.runtime(
    Layer.suspend(() => fixture.layer as Layer.Layer<EnvironmentRegistry.EnvironmentRegistry>),
  ),
}));
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: Atom.make({ isReady: true, entries: new Map() }) },
}));
vi.mock("../../state/shell", () => ({ environmentSnapshotAtom: () => Atom.make(null) }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { configValueAtom: () => Atom.make(null) },
}));
vi.mock("@t3tools/client-runtime/state/session", async (importActual) => ({
  ...(await importActual<object>()),
  createEnvironmentSessionAtoms: () => ({
    sessionStateAtom: (id: EnvironmentId) => (fixture.sessions as typeof sessions)(id),
  }),
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ isReady: true, presentation: null }),
}));
vi.mock("../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({ selectedThread: {}, selectedThreadProject: { title: "Repo" } }),
}));
vi.mock("../../state/use-selected-thread-worktree", () => ({
  useSelectedThreadWorktree: () => ({ selectedThreadCwd: "/repo" }),
}));
vi.mock("../../state/mediaActions", () => ({ useMediaActions: () => ({ actions: [] }) }));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string, _message: string, buttons: ReadonlyArray<AlertButton> = []) => {
    fixture.dialog = { title, buttons };
  },
}));
vi.mock("../../components/ui/AppBar", () => {
  type Props = ComponentProps<typeof import("../../components/ui/AppBar").AppBar>;
  type Items = NonNullable<Props["menus"]>[number]["items"];
  const renderItems = (items: Items): ReactNode =>
    items.map((item) =>
      "items" in item ? (
        renderItems(item.items)
      ) : (
        <button
          key={item.id}
          disabled={item.disabled}
          aria-description={item.subtitle}
          onClick={item.onPress}
        >
          {item.title}
        </button>
      ),
    );
  return {
    AppBar: (props: Props) => (
      <header>
        <h1>{props.title}</h1>
        <h2>{props.subtitle}</h2>
        {props.onBack ? <button onClick={props.onBack}>Back</button> : null}
        {props.onClose ? <button onClick={props.onClose}>Close</button> : null}
        {props.confirm ? (
          <button disabled={props.confirm.disabled} onClick={props.confirm.onPress}>
            {props.confirm.label}
          </button>
        ) : null}
        {props.menus?.map((menu) => renderItems(menu.items))}
      </header>
    ),
  };
});
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: (props: { readonly children?: ReactNode }) => props.children,
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: (props: { readonly detail: string }) => <output>{props.detail}</output>,
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/useBarInset", () => ({ useContentTopInset: () => 0 }));
vi.mock("../../components/LoadingScreen", () => ({ LoadingScreen: () => null }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => undefined }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: () => undefined }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  Inspector: (props: {
    readonly content: { readonly panes: ReadonlyArray<{ readonly render: () => ReactNode }> };
  }) => <aside>{props.content.panes[0]?.render()}</aside>,
  useAdaptiveWorkspaceLayout: () => ({ toggleAuxiliaryPane: () => undefined }),
  useWorkspacePaneState: () => ({ fileInspector: { supported: true }, panes: {} }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ appearance: { codeWordBreak: true } }),
}));
vi.mock("../settings/appearance/useAppearanceCodeSurface", () => ({
  useAppearanceCodeSurface: () => ({ codeSurface: { fontSize: 17, rowHeight: 28 } }),
}));
vi.mock("../review/reviewDiffRendering", () => ({ REVIEW_MONO_FONT_FAMILY: "mono" }));
vi.mock("../threads/ThreadRouteScreen", () => ({ ThreadRouteScreen: () => null }));
vi.mock("./FilePreviewFeedback", () => ({
  FilePreviewLoading: () => null,
  FilePreviewNotice: () => null,
}));
vi.mock("./DelimitedFilePreview", () => ({ DelimitedFilePreview: () => null }));
vi.mock("./AudioFilePreview", () => ({ AudioFilePreview: () => null }));
vi.mock("./FileMarkdownPreview", () => ({ FileMarkdownPreview: () => null }));
vi.mock("./FileContentSearch", () => ({
  FileContentSearch: () => null,
  FileSearchScopeControl: () => null,
}));
vi.mock("./FileTreeBrowser", () => ({ FileTreeBrowser: () => null }));
vi.mock("./useFileTreeEntries", () => ({ useFileTreeEntries: () => ({}) }));
vi.mock("./preload-workspace-file", () => ({ preloadWorkspaceFileContents: () => undefined }));
vi.mock("./SourceFileSurface", () => ({
  SourceFileSurface: (props: ComponentProps<typeof SourceFileSurface>) => {
    fixture.surface = props;
    return <pre>{props.contents}</pre>;
  },
}));
vi.mock("../../state/use-composer-drafts", () => ({ useComposerDraft: () => fixture.draft }));
vi.mock("../review/ReviewSheet", () => ({
  ReviewSelectionActionBar: (props: ComponentProps<typeof ReviewSelectionActionBar>) => (
    <footer>{props.title}</footer>
  ),
}));
vi.mock("./thread-file-navigator-pane", () => ({
  ThreadFileNavigatorPane: (props: { readonly onSelectFile: (path: string) => void }) =>
    ["a.ts", "b.ts"].map((path) => (
      <button key={path} onClick={() => props.onSelectFile(path)}>{`open ${path}`}</button>
    )),
}));
vi.mock("./WorkspaceFileImagePreview", () => ({ WorkspaceFileImagePreview: () => null }));
vi.mock("./WorkspaceFilePreviewError", () => ({ WorkspaceFilePreviewError: () => null }));
vi.mock("./WorkspaceFileVideoPreview", () => ({ WorkspaceFileVideoPreview: () => null }));
vi.mock("./WorkspaceFileWebPreview", () => ({ WorkspaceFileWebPreview: () => null }));
vi.mock("./workspaceFileAssetUrl", () => ({
  useWorkspaceFileAssetUrlState: () => ({ _tag: "Loading", resource: null }),
}));
vi.mock("./useFullFileText", () => ({
  MOBILE_FULL_FILE_MAX_BYTES: 0,
  useFullFileText: () => null,
}));

import { connectionAtomRuntime } from "../../connection/runtime";
import { reviewEnvironment } from "../../state/review";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { fileCommentComposerContext } from "../../lib/composerContext";
import type { ReviewSelectionActionBar } from "../review/ReviewSheet";
import type { SourceFileSurface } from "./SourceFileSurface";
import { ThreadFileScreen } from "./ThreadFilesRouteScreen";

const requireNavigation = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const {
  BaseNavigationContainer,
  CommonActions,
  createNavigationContainerRef,
  createNavigatorFactory,
  StackActions,
  StackRouter,
  useNavigationBuilder,
} = requireNavigation("@react-navigation/core") as typeof import("@react-navigation/native") & {
  readonly BaseNavigationContainer: typeof import("@react-navigation/native").NavigationContainer;
};

const environmentId = EnvironmentId.make("computer");
const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState, Error>>(AsyncResult.initial()),
);
fixture.sessions = sessions;

// Like a native stack: routes under the top one stay mounted.
function Stack(props: { readonly children: ReactNode; readonly initialRouteName: string }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
  return (
    <NavigationContent>
      {state.routes.map((route) => (
        <section key={route.key} data-route={route.name}>
          {descriptors[route.key]!.render()}
        </section>
      ))}
    </NavigationContent>
  );
}
const TestStack = createNavigatorFactory(Stack)() as unknown as {
  readonly Navigator: typeof Stack;
  readonly Screen: (props: {
    readonly name: string;
    readonly component: unknown;
    readonly initialParams?: object;
  }) => ReactNode;
};

function Diff() {
  const preview = useAtomValue(
    reviewEnvironment.diffPreview({
      environmentId,
      input: { cwd: "/repo", sourceKind: "working-tree" },
    }),
  );
  const data = AsyncResult.getOrElse(preview, () => null);
  return <code>{data?.sources[0]?.diff}</code>;
}

/** The computer's files, with the revision rules of the server's `WorkspaceFileSystem`. */
function makeComputer(files: Record<string, string>) {
  const disk = new Map(Object.entries(files));
  const revision = (contents: string) => `revision of ${contents}`;
  const fail = (failure: "file_changed" | "operation_failed") =>
    Effect.fail(new ProjectWriteFileError({ cwd: "/repo", relativePath: "a.ts", failure }));
  const computer = {
    disk,
    readOnly: false,
    loseNextReply: false,
    stallReads: false,
    writes: [] as Array<ProjectWriteFileInput>,
    client: {
      [WS_METHODS.projectsReadFile]: ({ relativePath, forEdit }: ProjectReadFileInput) =>
        Effect.suspend(() => {
          if (computer.stallReads) return Effect.never;
          const contents = disk.get(relativePath);
          if (contents === undefined || contents.includes("\0")) {
            return Effect.fail(
              new ProjectReadFileError({
                cwd: "/repo",
                relativePath,
                failure: contents === undefined ? "operation_failed" : "binary_file",
              }),
            );
          }
          return Effect.succeed({
            relativePath,
            contents,
            byteLength: contents.length,
            truncated: relativePath === "partial.ts",
            ...(forEdit && !computer.readOnly ? { revision: revision(contents) } : {}),
          });
        }),
      [WS_METHODS.projectsWriteFile]: (input: ProjectWriteFileInput) =>
        Effect.suspend(() => {
          computer.writes.push(input);
          const current = disk.get(input.relativePath);
          if (current === undefined) return fail("operation_failed");
          if (current !== input.contents && revision(current) !== input.expectedRevision) {
            return fail("file_changed");
          }
          disk.set(input.relativePath, input.contents);
          if (computer.loseNextReply) {
            computer.loseNextReply = false;
            return Effect.interrupt;
          }
          return Effect.succeed({
            relativePath: input.relativePath,
            revision: revision(input.contents),
          });
        }),
      [WS_METHODS.filesystemGetMetadata]: (input: { readonly paths: ReadonlyArray<string> }) =>
        Effect.sync(() => ({
          entries: input.paths.map((path) => {
            const contents = disk.get(path.replace("/repo/", ""));
            return contents === undefined ? null : { kind: "file", byteLength: contents.length };
          }),
        })),
      [WS_METHODS.reviewGetDiffPreview]: () =>
        Effect.sync(
          () =>
            ({
              cwd: "/repo",
              generatedAt: DateTime.makeUnsafe(0),
              sources: [{ kind: "working-tree", diff: `+${disk.get("a.ts")}` }],
            }) as unknown as ReviewDiffPreviewResult,
        ),
    },
  };
  return computer;
}

async function openFile(
  files: Record<string, string>,
  options: { readonly path?: string; readonly scopes?: ReadonlyArray<AuthEnvironmentScope> } = {},
) {
  const path = options.path ?? "a.ts";
  const computer = makeComputer(files);
  const connected: SupervisorConnectionState = {
    ...AVAILABLE_CONNECTION_STATE,
    phase: "connected",
    desired: true,
    network: "online",
    attempt: 1,
    generation: 1,
  };
  const offline: SupervisorConnectionState = { ...connected, phase: "offline" };
  const session = Option.some({ client: computer.client } as unknown as RpcSession);
  let setOnline: (online: boolean) => Effect.Effect<void> = () => Effect.void;
  fixture.layer = Layer.effect(
    EnvironmentRegistry.EnvironmentRegistry,
    Effect.gen(function* () {
      const state = yield* SubscriptionRef.make<SupervisorConnectionState>(connected);
      const sessionRef = yield* SubscriptionRef.make<Option.Option<RpcSession>>(session);
      setOnline = (online) =>
        SubscriptionRef.set(state, online ? connected : offline).pipe(
          Effect.andThen(SubscriptionRef.set(sessionRef, online ? session : Option.none())),
        );
      const service = EnvironmentSupervisor.EnvironmentSupervisor;
      const supervisor = service.of({
        target: new PrimaryConnectionTarget({
          environmentId,
          label: "Computer",
          httpBaseUrl: "https://computer.test",
          wsBaseUrl: "wss://computer.test",
        }),
        state,
        session: sessionRef,
      } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
      return {
        run: (_id, effect) => Effect.provideService(effect, service, supervisor),
        followStream: (_id, stream) => Stream.provideService(stream, service, supervisor),
      } as EnvironmentRegistry.EnvironmentRegistry["Service"];
    }),
  );
  fixture.dialog = null;
  const registry = AtomRegistry.make();
  const grant = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
    registry.set(
      sessions(environmentId),
      AsyncResult.success({ authenticated: true, scopes, permissions: scopes } as never),
    );
  registry.mount(sessions(environmentId));
  const online = connectionAtomRuntime.fn((value: boolean) => setOnline(value));
  registry.mount(online);
  grant(options.scopes ?? [AuthFilesystemReadScope, AuthFilesystemWriteScope]);

  const navigation = createNavigationContainerRef<Record<string, object | undefined>>();
  const element = document.createElement("div");
  const root = createRoot(element);
  const file = (filePath: string) => ({
    environmentId,
    threadId: "thread",
    path: filePath.split("/"),
  });
  root.render(
    <RegistryContext.Provider value={registry}>
      <BaseNavigationContainer ref={navigation}>
        <TestStack.Navigator initialRouteName="Review">
          <TestStack.Screen name="Review" component={Diff} />
          <TestStack.Screen name="Thread" component={Diff} />
          <TestStack.Screen name="ThreadFile" component={ThreadFileScreen} />
          <TestStack.Screen name="ThreadReviewComment" component={Diff} />
        </TestStack.Navigator>
      </BaseNavigationContainer>
    </RegistryContext.Provider>,
  );
  await vi.waitFor(() => expect(navigation.isReady()).toBe(true));
  navigation.dispatch(StackActions.push("ThreadFile", file(path)));

  const button = (label: string) => {
    const found = [...element.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === label,
    );
    if (!found) throw new Error(`No ${label} button`);
    return found;
  };
  const screen = {
    computer,
    navigation,
    file,
    grant,
    button,
    tap: (label: string) => button(label).click(),
    editor: () => element.querySelector("textarea"),
    viewer: () => element.querySelector("pre")?.textContent,
    offers: (label: string) =>
      [...element.querySelectorAll("button")].some(({ textContent }) => textContent === label),
    subtitle: () => element.querySelector("h2")?.textContent,
    surface: () => fixture.surface as ComponentProps<typeof SourceFileSurface>,
    selectionBar: () => element.querySelector("footer")?.textContent,
    error: () => element.querySelector("output")?.textContent,
    diff: () => element.querySelector("code")?.textContent,
    routes: () =>
      (navigation.getRootState()?.routes ?? []).map(({ name, params }) => [name, params]),
    type: (text: string) => {
      (fixture.input as TextInputProps).onChangeText?.(text);
      return vi.waitFor(() => expect(screen.editor()?.value).toBe(text));
    },
    edit: async () => {
      await vi.waitFor(() => expect(button("Edit").disabled).toBe(false));
      button("Edit").click();
      await vi.waitFor(() => expect(screen.editor()).not.toBeNull());
    },
    /** Answers the open dialog. */
    choose: async (label: string) => {
      await vi.waitFor(() => expect(fixture.dialog).not.toBeNull());
      const buttons = fixture.dialog!.buttons as ReadonlyArray<AlertButton>;
      const choice = buttons.find(({ text }) => text === label);
      if (!choice) throw new Error(`No ${label} in ${buttons.map(({ text }) => text).join()}`);
      fixture.dialog = null;
      choice.onPress?.();
    },
    failedSave: async () => {
      await vi.waitFor(() => expect(fixture.dialog?.title).toBe("Could not save file"));
      fixture.dialog = null;
      await vi.waitFor(() => expect(screen.editor()?.readOnly).toBe(false));
    },
    connect: (value: boolean) => registry.set(online, value),
    [Symbol.dispose]: () => {
      root.unmount();
      registry.dispose();
    },
  };
  return screen;
}

describe("editing", () => {
  it("saves with the opened revision and shows the result in the viewer and the diff", async () => {
    using screen = await openFile({ "a.ts": "one\r\ntwo" });
    await vi.waitFor(() => expect(screen.diff()).toBe("+one\r\ntwo"));
    await screen.edit();
    expect(screen.button("Save").disabled).toBe(true);
    expect(fixture.input).toMatchObject({
      autoCapitalize: "none",
      autoCorrect: false,
      spellCheck: false,
      smartInsertDelete: false,
      style: { fontFamily: "mono", fontSize: 17, lineHeight: 28 },
    });

    await screen.type("one\nTWO");
    screen.computer.stallReads = true;
    screen.tap("Save");

    await vi.waitFor(() => expect(screen.viewer()).toBe("one\r\nTWO"));
    await vi.waitFor(() => expect(screen.diff()).toBe("+one\r\nTWO"));
    expect(screen.editor()).toBeNull();
    expect(screen.computer.writes).toEqual([
      {
        cwd: "/repo",
        relativePath: "a.ts",
        contents: "one\r\nTWO",
        expectedRevision: "revision of one\r\ntwo",
      },
    ]);
  });

  it("types plain quotes when the keyboard sends curly ones", async () => {
    using screen = await openFile({ "a.ts": "x = " });
    await screen.edit();
    (fixture.input as TextInputProps).onChangeText?.("x = “");
    await vi.waitFor(() => expect(screen.editor()?.value).toBe('x = "'));
  });

  it.each([
    ["an image", { "a.png": "png" }, "a.png", undefined],
    ["a binary file", { "a.bin": "a\0b" }, "a.bin", undefined],
    ["a file over the limit", { "a.ts": "x".repeat(64 * 1024 + 1) }, "a.ts", undefined],
    ["a file outside the workspace", { "/etc/hosts": "hosts" }, "/etc/hosts", undefined],
    ["a read-only connection", { "a.ts": "one" }, "a.ts", [AuthFilesystemReadScope]],
  ] as const)("disables Edit with a reason for %s", async (_, files, path, scopes) => {
    using screen = await openFile(files, { path, ...(scopes ? { scopes } : {}) });
    await vi.waitFor(() => expect(screen.button("Edit").disabled).toBe(true));
    expect(screen.button("Edit").getAttribute("aria-description")).not.toBeNull();
  });

  it("refuses a file the computer cannot guard with a revision", async () => {
    using screen = await openFile({ "a.ts": "one" });
    screen.computer.readOnly = true;
    await vi.waitFor(() => expect(screen.button("Edit").disabled).toBe(false));
    screen.tap("Edit");
    await vi.waitFor(() => expect(screen.error()).toContain("read-only"));
    screen.tap("Close");
    await vi.waitFor(() => expect(screen.viewer()).toBe("one"));
  });
});

describe("a file changed on the computer", () => {
  const conflict = async (theirs = "theirs") => {
    const screen = await openFile({ "a.ts": "one" });
    await screen.edit();
    await screen.type("mine");
    screen.computer.disk.set("a.ts", theirs);
    screen.tap("Save");
    await vi.waitFor(() => expect(fixture.dialog?.title).toBe("File changed on the computer"));
    expect(screen.computer.disk.get("a.ts")).toBe(theirs);
    return screen;
  };

  it("keeps editing, and asks again on the next save", async () => {
    using screen = await conflict();
    await screen.choose("Keep editing");
    expect(screen.editor()?.value).toBe("mine");
    screen.tap("Save");
    await vi.waitFor(() => expect(fixture.dialog?.title).toBe("File changed on the computer"));
    expect(screen.computer.disk.get("a.ts")).toBe("theirs");
  });

  it("reloads the computer's version, which then saves cleanly", async () => {
    using screen = await conflict();
    await screen.choose("Reload");
    await vi.waitFor(() => expect(screen.editor()?.value).toBe("theirs"));
    expect(screen.button("Save").disabled).toBe(true);
    await screen.type("theirs, edited");
    screen.tap("Save");
    await vi.waitFor(() => expect(screen.viewer()).toBe("theirs, edited"));
  });

  it("does not reload a version that outgrew the size limit, but can overwrite it", async () => {
    using screen = await conflict("x".repeat(64 * 1024 + 1));
    await expect(screen.choose("Reload")).rejects.toThrow("No Reload");
    await screen.choose("Overwrite");
    await vi.waitFor(() => expect(screen.viewer()).toBe("mine"));
  });

  it("overwrites only the version the person was told about", async () => {
    using screen = await conflict();
    screen.computer.disk.set("a.ts", "changed again");
    await screen.choose("Overwrite");
    await vi.waitFor(() => expect(fixture.dialog?.title).toBe("File changed on the computer"));
    expect(screen.computer.disk.get("a.ts")).toBe("changed again");
    await screen.choose("Overwrite");
    await vi.waitFor(() => expect(screen.viewer()).toBe("mine"));
    expect(screen.computer.disk.get("a.ts")).toBe("mine");
  });
});

describe("a save that does not finish", () => {
  it("keeps the text through a lost connection and file access, then saves", async () => {
    using screen = await openFile({ "a.ts": "one" });
    await screen.edit();
    await screen.type("mine");
    screen.connect(false);
    screen.grant([]);
    screen.tap("Save");
    await screen.failedSave();
    expect(screen.editor()?.value).toBe("mine");

    screen.connect(true);
    screen.grant([AuthFilesystemReadScope, AuthFilesystemWriteScope]);
    screen.tap("Save");
    await vi.waitFor(() => expect(screen.viewer()).toBe("mine"));
  });

  it("does not report its own save as a conflict when only the reply was lost", async () => {
    using screen = await openFile({ "a.ts": "one" });
    await screen.edit();
    await screen.type("mine");
    screen.computer.loseNextReply = true;
    screen.tap("Save");
    await screen.failedSave();
    // The computer may hold "mine" by now, so typing the opened text back is still a change.
    await screen.type("one");
    expect(screen.button("Save").disabled).toBe(false);
    await screen.type("mine, more");
    screen.tap("Save");
    await vi.waitFor(() => expect(screen.viewer()).toBe("mine, more"));
    expect(fixture.dialog).toBeNull();
  });

  it("does not recreate a file deleted on the computer", async () => {
    using screen = await openFile({ "a.ts": "one" });
    await screen.edit();
    await screen.type("mine");
    screen.computer.disk.delete("a.ts");
    screen.tap("Save");
    await screen.failedSave();
    expect(screen.editor()?.value).toBe("mine");
    expect(screen.computer.disk.has("a.ts")).toBe(false);
  });
});

describe("leaving", () => {
  const start = async (text?: string) => {
    const screen = await openFile({ "a.ts": "one", "b.ts": "two" });
    await screen.edit();
    if (text !== undefined) await screen.type(text);
    return screen;
  };
  type Screen = Awaited<ReturnType<typeof openFile>>;
  const back = (screen: Screen) => screen.navigation.dispatch(CommonActions.goBack());
  const ways: ReadonlyArray<[string, (screen: Screen) => void, (screen: Screen) => void]> = [
    ["the close button", (screen) => screen.tap("Close"), (screen) => showsFile(screen, "a.ts")],
    // Header back, swipe back and Android back all reach the navigator as this action.
    ["back", back, (screen) => showsFile(screen, "a.ts")],
    [
      "another file in the navigator pane",
      (screen) => screen.tap("open b.ts"),
      (screen) => showsFile(screen, "b.ts"),
    ],
    [
      "another thread",
      (screen) => screen.navigation.dispatch(StackActions.replace("Thread", { threadId: "next" })),
      (screen) => expect(screen.routes().at(-1)).toEqual(["Thread", { threadId: "next" }]),
    ],
  ];
  const showsFile = (screen: Screen, path: string) => {
    expect(screen.routes()).toEqual([
      ["Review", undefined],
      ["ThreadFile", screen.file(path)],
    ]);
    expect(screen.viewer()).toBe(path === "a.ts" ? "one" : "two");
  };

  it.each(ways)("asks before %s drops unsaved changes", async (_, leave, arrived) => {
    using screen = await start("mine");
    leave(screen);
    expect(fixture.dialog?.title).toBe("Discard changes?");
    await screen.choose("Keep editing");
    expect(screen.editor()?.value).toBe("mine");
    expect(screen.routes().at(-1)).toEqual(["ThreadFile", screen.file("a.ts")]);

    leave(screen);
    await screen.choose("Discard changes");
    await vi.waitFor(() => arrived(screen));
    expect(screen.editor()).toBeNull();
    expect(screen.computer.writes).toEqual([]);
  });

  it.each(ways)("lets %s through when nothing changed", async (_, leave, arrived) => {
    using screen = await start();
    leave(screen);
    await vi.waitFor(() => arrived(screen));
    expect(fixture.dialog).toBeNull();
  });

  it("saves to the opened file even when the route moves to another one", async () => {
    using screen = await start("mine");
    screen.navigation.dispatch(CommonActions.navigate("ThreadFile", screen.file("b.ts")));
    await vi.waitFor(() =>
      expect(screen.routes().at(-1)).toEqual(["ThreadFile", screen.file("b.ts")]),
    );
    screen.tap("Save");
    await vi.waitFor(() => expect(screen.viewer()).toBe("two"));
    expect([...screen.computer.disk]).toEqual([
      ["a.ts", "mine"],
      ["b.ts", "two"],
    ]);
  });
});

describe("commenting on lines", () => {
  const openViewer = async (path: string, files: Record<string, string>) => {
    const screen = await openFile(files, { path });
    await vi.waitFor(() => expect(screen.offers("Edit")).toBe(true));
    return screen;
  };

  it("works without write access and opens the comment sheet over the file", async () => {
    using screen = await openFile({ "a.ts": "one\ntwo" }, { scopes: [AuthFilesystemReadScope] });
    await vi.waitFor(() => expect(screen.offers("Comment on lines")).toBe(true));
    expect(screen.button("Edit").disabled).toBe(true);
    screen.surface().onPressLine?.(2);
    await vi.waitFor(() =>
      expect(screen.routes().at(-1)).toEqual([
        "ThreadReviewComment",
        { environmentId, threadId: "thread" },
      ]),
    );
  });

  it("drops a started range when editing begins, and offers none during it", async () => {
    using screen = await openViewer("a.ts", { "a.ts": "one\ntwo" });
    await vi.waitFor(() => expect(screen.offers("Comment on lines")).toBe(true));
    screen.tap("Comment on lines");
    await vi.waitFor(() => expect(screen.selectionBar()).toBe("Select range start"));
    screen.surface().onPressLine?.(1);
    await vi.waitFor(() => expect(screen.selectionBar()).toBe("Select range end"));
    await screen.edit();
    expect(screen.offers("Comment on lines")).toBe(false);
    screen.tap("Close");
    await vi.waitFor(() => expect(screen.viewer()).toBe("one\ntwo"));
    expect(screen.selectionBar()).toBe("");
    expect(screen.surface().selectedLines).toBeNull();
  });

  it("is offered for source text only", async () => {
    using screen = await openViewer("a.csv", { "a.csv": "one,two" });
    await vi.waitFor(() => expect(screen.offers("Copy contents")).toBe(true));
    expect(screen.offers("Comment on lines")).toBe(false);
    screen.tap("Source");
    await vi.waitFor(() => expect(screen.offers("Comment on lines")).toBe(true));
  });

  it("is not offered for a partly loaded file", async () => {
    using screen = await openViewer("partial.ts", { "partial.ts": "one\ntwo" });
    await vi.waitFor(() => expect(screen.viewer()).toBe("one\ntwo"));
    expect(screen.offers("Comment on lines")).toBe(false);
    expect(screen.surface().onPressLine).toBeUndefined();
  });

  it("shows how many comments on this file wait in the draft", async () => {
    const record = fileCommentComposerContext({
      id: "comment",
      filePath: "a.ts",
      startLine: 1,
      endLine: 1,
      text: "Why?",
      contents: "one",
    });
    fixture.draft = {
      text: formatComposerContextReference(record),
      context: { version: 1, records: [record] },
    };
    onTestFinished(() => {
      fixture.draft = { text: "" };
    });
    using screen = await openViewer("a.ts", { "a.ts": "one" });
    expect(screen.subtitle()).toBe("Repo · 1 comment");
  });

  // The build fixes `Platform.OS`; T3_MOBILE_TEST_PLATFORM=android tests the other platform.
  const isAndroid = process.env["T3_MOBILE_TEST_PLATFORM"] === "android";
  it.skipIf(isAndroid)("holds a line to start a range, and Select text drops it", async () => {
    using screen = await openViewer("a.ts", { "a.ts": "one\ntwo" });
    await vi.waitFor(() => expect(screen.offers("Comment on lines")).toBe(true));
    screen.surface().onLongPressLine?.(1);
    await vi.waitFor(() => expect(screen.selectionBar()).toBe("Select range end"));
    screen.tap("Select text");
    await vi.waitFor(() => expect(screen.surface().selectable).toBe(true));
    expect(screen.offers("Comment on lines")).toBe(false);
    screen.tap("Done selecting");
    await vi.waitFor(() => expect(screen.offers("Comment on lines")).toBe(true));
    expect(screen.selectionBar()).toBe("");
  });

  it.runIf(isAndroid)("holds a line to select text, and leaves that to pick a range", async () => {
    using screen = await openViewer("a.ts", { "a.ts": "one\ntwo" });
    await vi.waitFor(() => expect(screen.offers("Comment on lines")).toBe(true));
    screen.surface().onLongPressLine?.(2);
    await vi.waitFor(() => expect(screen.surface().selectable).toBe(true));
    expect(screen.selectionBar()).toBe("");

    screen.tap("Comment on lines");
    await vi.waitFor(() => expect(screen.surface().selectable).toBe(false));
    expect(screen.selectionBar()).toBe("Select range start");
    screen.surface().onPressLine?.(1);
    await vi.waitFor(() => expect(screen.surface().selectedLines).toEqual({ start: 1, end: 1 }));
  });
});
