#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { _electron, chromium, type Page } from "playwright-core";

class VerificationError extends Schema.TaggedError<
  VerificationError,
  { readonly brand: unique symbol }
>()("VerificationError", {
  message: Schema.String,
}) {}

const runUI = <T>(operation: () => Promise<T>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new VerificationError({ message: String(cause) }),
  });

const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodePairing = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ credential: Schema.NonEmptyString })),
);
const ReplayEdit = Schema.Struct({
  type: Schema.Literal("diff"),
  oldText: Schema.String,
  newText: Schema.String,
});

const decodeEditFrame = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      frame: Schema.Struct({
        params: Schema.Struct({
          update: Schema.Struct({ content: Schema.NonEmptyArray(ReplayEdit) }),
        }),
      }),
    }),
  ),
);

const checkConversation = Effect.fn("checkConversation")(function* ({
  desktop,
  editor,
  credential,
  file,
  edit,
}: {
  readonly desktop: Page;
  readonly editor: Page;
  readonly credential: string;
  readonly file: string;
  readonly edit: typeof ReplayEdit.Type;
}) {
  const fs = yield* FileSystem.FileSystem;
  const press = (key: string) => editor.keyboard.press(key);
  const host = editor.locator("iframe.webview").first();
  const sidebar = host.contentFrame().frameLocator("iframe").first();
  const button = (name: string) => sidebar.getByRole("button", { name, exact: true });
  const composer = sidebar.getByRole("textbox", { name: "Message" });
  const ask = async (model: string, prompt: string) => {
    await sidebar.getByLabel("Provider and model").selectOption({ label: model });
    await composer.fill(prompt);
    await composer.press("Enter");
  };
  const openOnDesktop = async (title: string) => {
    await desktop.bringToFront();
    await desktop.locator("li[data-thread-item]", { hasText: title }).first().click();
  };
  const hideSidebar = async () => {
    // Send the shortcut from the workbench so its key-up target survives webview disposal.
    await press("Control+1");
    await editor.locator(".monaco-editor:focus-within").first().waitFor();
    await press("Control+b");
    await host.waitFor({ state: "hidden" });
  };
  const start = "Start a conversation on desktop";
  const followUp = "Continue while VS Code is hidden";
  const send = async (message: string) => {
    await desktop.bringToFront();
    await desktop.getByTestId("composer-editor").click();
    await desktop.keyboard.insertText(message);
    await desktop.getByRole("button", { name: "Submit message" }).click();
  };

  yield* Effect.log("Pairing VS Code and following a desktop conversation across sidebar disposal");
  yield* runUI(async () => {
    await desktop.bringToFront();
    await desktop.getByRole("button", { name: "Showcase" }).click();
    await desktop.getByText("Multi turn, Replay", { exact: true }).click();
    await desktop.keyboard.press("Escape");
    await desktop.getByRole("button", { name: "Multi turn", exact: true }).waitFor();
    await send(start);
    await desktop.getByText("first fixture turn complete").last().waitFor();
    await editor.bringToFront();
    await editor.locator(".activitybar [aria-label*=Loopy]").first().waitFor();
    await press("Control+Shift+p");
    await editor.locator(".quick-input-widget input").first().fill(">Open Loopy");
    await editor
      .locator(".quick-input-list .monaco-list-row", { hasText: "Open Loopy" })
      .first()
      .click();
    await button("Enter pairing code").click();
    await editor.locator(".quick-input-widget input[type=password]").first().focus();
    await editor.keyboard.insertText(credential);
    await press("Enter");
    await sidebar.getByRole("button", { name: start }).click();
    await sidebar.getByText("first fixture turn complete", { exact: true }).waitFor();
    await hideSidebar();
    await send(followUp);
    await desktop.getByText("second fixture turn complete").last().waitFor();
    await editor.bringToFront();
    await press("Control+b");
    await sidebar.getByText("second fixture turn complete", { exact: true }).waitFor();
    await sidebar.getByText("first fixture turn complete", { exact: true }).waitFor();
  });
  yield* Effect.log("Restoring an unfinished answer and resolving it on desktop");
  yield* runUI(async () => {
    await button("Back to threads").click();
    await button("Create new thread").click();
    const question = "Choose a preference";
    await ask("Question", question);
    const choice = sidebar.getByRole("radio", { name: "UI flexibility" });
    await choice.check();
    await hideSidebar();
    await press("Control+b");
    await button("Submit answers").waitFor();
    if (!(await choice.isChecked())) throw new Error("Hiding the sidebar lost the unsent answer");
    await hideSidebar();
    await openOnDesktop(question);
    await desktop.getByText("Strict schemas (Recommended)", { exact: true }).first().click();
    await desktop.getByRole("button", { name: "Submit", exact: true }).click();
    await desktop.getByText("plan questions fixture complete").last().waitFor();
    await editor.bringToFront();
    await press("Control+b");
    await sidebar.getByText("plan questions fixture complete", { exact: true }).waitFor();
    await sidebar.locator("aside", { hasText: "Strict schemas (Recommended)" }).waitFor();
    await button("Submit answers").waitFor({ state: "hidden" });
  });
  yield* Effect.log("Sending selected code and approving an edit by keyboard");
  const approval = desktop.getByRole("button", { name: "Approve", exact: true });
  yield* runUI(async () => {
    await button("Back to threads").click();
    await button("Create new thread").waitFor();
    await hideSidebar();
    await press("Control+Home");
    await press("Control+Shift+End");
    await press("Control+l");
    await sidebar.locator("textarea:focus").waitFor();
    await sidebar.getByText("src/math.ts#L1–3", { exact: true }).waitFor();
    const prompt = "Add a clamp helper next to sum";
    await ask("Showcase", prompt);
    await button("Approve once").waitFor();
    await openOnDesktop(prompt);
    await approval.waitFor();
    await desktop.getByText("Editor snapshot src/math.ts#L1–3", { exact: false }).first().waitFor();
    await editor.bringToFront();
    await button("Approve once").focus();
    await press("Enter");
    await sidebar.locator("aside", { hasText: "Approved once" }).waitFor();
  });
  // Replay emits the approved diff without writing it. Only the test repository receives the edit.
  yield* fs.writeFileString(file, edit.newText);
  yield* Effect.log("Comparing Git snapshots in the native diff and disconnecting VS Code");
  yield* runUI(async () => {
    await approval.waitFor({ state: "hidden" });
    await button("Review changes").click();
    const diff = editor.locator(".monaco-diff-editor");
    await diff.locator(".modified .view-line", { hasText: /function\s+clamp/ }).waitFor();
    for (const [side, expected] of [
      ["original", edit.oldText],
      ["modified", edit.newText],
    ]) {
      const lines = await diff.locator(`.${side} .view-line`).allTextContents();
      if (lines.join("\n").replaceAll("\u00a0", " ") !== expected) {
        throw new Error(`Unexpected ${side} snapshot in the native VS Code diff`);
      }
    }
    await button("Disconnect").click();
    await button("Enter pairing code").waitFor();
    await openOnDesktop(start);
    await desktop.getByText(followUp, { exact: true }).waitFor();
  });
});

export const verifyVSCode = Effect.fn("verifyVSCode")(function* (options: {
  readonly codeDir: string;
  readonly codeCli: Option.Option<string>;
  readonly electron: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* path.fromFileUrl(new URL("../", import.meta.url));
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "loopy-vscode-" });
  const state = path.join(home, ".loopy");
  const folder = path.join(home, "playground");
  const file = path.join(folder, "src/math.ts");
  const profile = path.join(home, "profile");
  const node = yield* HostProcess.ExecutablePath;
  const source = yield* HostProcess.Environment;
  const env: Record<string, string> = {
    HOME: home,
    T3CODE_HOME: state,
    T3CODE_TELEMETRY_ENABLED: "false",
    T3CODE_DISABLE_AUTO_UPDATE: "true",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  for (const key of ["PATH", "DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "USER"]) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  const run = Effect.fn("run")(function* (executable: string, args: string[]) {
    const child = yield* spawner.spawn(
      ChildProcess.make(executable, args, {
        cwd: folder,
        env,
        stdout: "pipe",
        stderr: "inherit",
      }),
    );
    const output = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString);
    const code = yield* child.exitCode;
    if (code !== 0)
      return yield* new VerificationError({ message: `${executable} exited with ${code}` });
    return output;
  }, Effect.scoped);
  const loopy = (...args: string[]) =>
    run(node, [path.join(root, "apps/server/dist/bin.mjs"), ...args, "--base-dir", state]);
  const codeArgs = [
    "--user-data-dir",
    profile,
    "--extensions-dir",
    path.join(home, "extensions"),
    "--use-inmemory-secretstorage",
    "--password-store=basic",
    "--no-sandbox",
    "--disable-gpu",
  ];
  const codeDir = path.resolve(options.codeDir);
  const codeCli = Option.match(options.codeCli, {
    onNone: () => path.join(codeDir, "bin/code"),
    onSome: (cli) => path.resolve(cli),
  });
  const code = (...args: string[]) => run(codeCli, [...codeArgs, ...args]);
  for (const dir of [
    path.join(state, "userdata"),
    path.join(profile, "User"),
    path.dirname(file),
  ]) {
    yield* fs.makeDirectory(dir, { recursive: true });
  }
  yield* fs.writeFileString(
    path.join(state, "userdata/settings.json"),
    yield* encodeSettings({
      // VS Code lists only conversations in the checkout it has open.
      defaultThreadEnvMode: "local",
      providerInstances: {
        sidebarReplay: {
          displayName: "Replay",
          driver: "acpRegistry",
          config: {
            source: "local",
            commandPath: node,
            commandArgs: [path.join(root, "apps/server/scripts/dev-replay-agent.ts")],
          },
        },
      },
    }),
  );
  yield* fs.writeFileString(
    path.join(profile, "User/settings.json"),
    yield* encodeSettings({
      "workbench.startupEditor": "none",
      "workbench.sideBar.location": "right",
      "workbench.secondarySideBar.defaultVisibility": "hidden",
      "editor.minimap.enabled": false,
      "chat.disableAIFeatures": true,
      "telemetry.telemetryLevel": "off",
      "extensions.autoUpdate": false,
      "update.mode": "none",
      "extensions.ignoreRecommendations": true,
      "git.autofetch": false,
      "window.titleBarStyle": "custom",
    }),
  );
  yield* fs.writeFileString(
    path.join(profile, "User/keybindings.json"),
    yield* encodeSettings([
      {
        key: "ctrl+l",
        command: "loopy.sendSelection",
        when: "editorTextFocus && editorHasSelection && isWorkspaceTrusted && resourceScheme == file && !remoteName",
      },
    ]),
  );
  const transcript = yield* fs.readFileString(
    path.join(root, "apps/server/scripts/dev-replay/showcase_transcript.ndjson"),
  );
  const frame = transcript
    .split("\n")
    .map((line) => decodeEditFrame(line))
    .find(Option.isSome);
  if (!frame)
    return yield* new VerificationError({ message: "Replay showcase is missing an edit" });
  const edit = frame.value.frame.params.update.content[0];
  yield* fs.writeFileString(file, edit.oldText);
  yield* run("git", ["init", "-qb", "main"]);
  yield* run("git", ["add", "src/math.ts"]);
  yield* run("git", [
    "-c",
    "user.name=Local Test",
    "-c",
    "user.email=local@example.invalid",
    "commit",
    "-qm",
    "Initial",
  ]);
  yield* loopy("project", "add", folder);
  yield* code("--install-extension", path.join(root, "apps/vscode/dist/loopy.vsix"));

  yield* Effect.scoped(
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(
        runUI(() =>
          _electron.launch({
            executablePath: path.resolve(options.electron),
            env,
            args: [
              path.join(root, "apps/desktop"),
              "--no-sandbox",
              "--disable-gpu",
              "--password-store=basic",
            ],
          }),
        ),
        (app) => {
          const child = app.process();
          return runUI(() => app.close()).pipe(
            Effect.timeout("10 seconds"),
            Effect.catch(() => Effect.sync(() => child.kill("SIGKILL"))),
          );
        },
      );
      const desktop = yield* runUI(() => app.firstWindow());
      desktop.setDefaultTimeout(30_000);
      yield* runUI(() => desktop.getByRole("button", { name: "Showcase" }).waitFor());
      const pairing = yield* decodePairing(
        yield* loopy(
          "auth",
          "pairing",
          "create",
          "--scope",
          "orchestration:read",
          "--scope",
          "orchestration:operate",
          "--json",
        ),
      );
      const vs = yield* spawner.spawn(
        ChildProcess.make(
          path.join(codeDir, "code"),
          [
            ...codeArgs,
            "--remote-debugging-port=0",
            "--disable-workspace-trust",
            "--new-window",
            folder,
            file,
          ],
          { env, cwd: folder, stdout: "ignore", stderr: "pipe", forceKillAfter: "5 seconds" },
        ),
      );
      const endpoint = yield* vs.stderr.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.map((line) => /DevTools listening on (ws:\/\/\S+)/.exec(line)?.[1]),
        Stream.filter((value) => value !== undefined),
        Stream.runHead,
        Effect.timeout("45 seconds"),
      );
      if (Option.isNone(endpoint))
        return yield* new VerificationError({ message: "VS Code exited before startup" });
      const browser = yield* Effect.acquireRelease(
        runUI(() => chromium.connectOverCDP(endpoint.value)),
        (browser) => Effect.promise(() => browser.close()),
      );
      const context = browser.contexts()[0]!;
      const editor = context.pages()[0] ?? (yield* runUI(() => context.waitForEvent("page")));
      editor.setDefaultTimeout(30_000);
      yield* checkConversation({
        desktop,
        editor,
        credential: pairing.credential,
        file,
        edit,
      }).pipe(Effect.timeout("2 minutes"));
    }),
  );
  yield* code("--uninstall-extension", "aaf1007.loopy-vscode");
  if ((yield* code("--list-extensions")).trim()) {
    return yield* new VerificationError({
      message: "The isolated VS Code profile still has extensions after uninstall",
    });
  }
  yield* Effect.log(
    "VS Code and Loopy desktop completed the conversation, native diff and disconnect checks.",
  );
}, Effect.scoped);

if (import.meta.main) {
  const command = Command.make(
    "verify-vscode",
    {
      codeDir: Flag.String("code-dir").pipe(
        Flag.withDescription("Extracted Linux VS Code directory containing code and bin/code."),
      ),
      codeCli: Flag.String("code-cli").pipe(
        Flag.withDescription("Override bin/code for extension management only."),
        Flag.optional,
      ),
      electron: Flag.String("electron").pipe(
        Flag.withDescription("Electron executable for the built Loopy desktop app."),
      ),
    },
    verifyVSCode,
  );
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
