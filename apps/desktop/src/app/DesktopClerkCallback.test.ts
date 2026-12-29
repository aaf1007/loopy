// @effect-diagnostics nodeBuiltinImport:off - Clerk's real bridge needs an event emitter for Electron's app and a private token directory.
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodePathLayer from "@effect/platform-node/NodePath";
import { assert, it } from "@effect/vitest";
import { desktopPreviewBuild } from "@t3tools/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterAll, beforeEach, vi } from "vite-plus/test";

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown;
type Scheme = { scheme: string; privileges?: Record<string, boolean> };

const electron = vi.hoisted(() => ({
  app: undefined as unknown as NodeEvents.EventEmitter,
  claimedSchemes: [] as string[],
  ipcHandlers: new Map<string, IpcHandler>(),
  openExternal: vi.fn(async (_url: string) => undefined),
  /** The scheme lists Electron passes to page processes. */
  pageSchemes: {} as Record<string, readonly string[]>,
}));

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  electron.app = Object.assign(new EventEmitter(), {
    hasSingleInstanceLock: () => true,
    setAsDefaultProtocolClient: (scheme: string) => electron.claimedSchemes.push(scheme) > 0,
  });
  return {
    app: electron.app,
    BrowserWindow: { fromWebContents: () => null },
    ipcMain: {
      handle: (channel: string, handler: IpcHandler) => electron.ipcHandlers.set(channel, handler),
      removeHandler: (channel: string) => electron.ipcHandlers.delete(channel),
    },
    protocol: {
      // Electron rebuilds these lists on each call and only skips a list that comes out empty.
      registerSchemesAsPrivileged: (schemes: readonly Scheme[]) => {
        for (const privilege of ["secure", "corsEnabled", "supportFetchAPI"]) {
          const granted = schemes.filter((entry) => entry.privileges?.[privilege] === true);
          if (granted.length === 0) continue;
          electron.pageSchemes[privilege] = granted.map((entry) => entry.scheme);
        }
      },
    },
    shell: { openExternal: electron.openExternal },
  };
});
vi.mock("@clerk/electron/storage", () => ({
  storage: () => ({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
}));
vi.mock("@clerk/electron-passkeys", () => ({ default: { isAvailable: () => false } }));

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopClerk from "./DesktopClerk.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopPreReadyFileSystem from "./DesktopPreReadyFileSystem.ts";
import * as DesktopWebLinks from "./DesktopWebLinks.ts";

const tempDirectory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "loopy-clerk-callback-"));
afterAll(() => NodeFS.rmSync(tempDirectory, { recursive: true, force: true }));

beforeEach(() => {
  electron.claimedSchemes.length = 0;
  electron.ipcHandlers.clear();
  electron.pageSchemes = {};
});

const mainFrame = {};
const page = { sender: { getType: () => "window", mainFrame }, senderFrame: mainFrame };
const invokeFromPage = (channel: string, ...args: unknown[]) =>
  Promise.resolve(electron.ipcHandlers.get(channel)!(page, ...args));

const GOOGLE = "https://accounts.google.com/o/oauth2/auth";

it.effect.each([
  {
    build: "Stable on macOS",
    version: "1.0.0",
    platform: "darwin",
    origin: "loopy",
    callback: "loopy",
  },
  {
    build: "Labs on macOS",
    version: "0.1.11-labs.20261229.1",
    platform: "darwin",
    origin: "loopy",
    callback: "loopy-labs",
  },
  {
    build: "Preview on macOS",
    version: "0.1.11-preview.20261214.43",
    platform: "darwin",
    origin: "loopy",
    callback: "loopy-preview",
  },
  {
    build: "development on macOS",
    version: "0.0.0",
    platform: "darwin",
    origin: "loopy-dev",
    callback: "loopy-dev",
  },
  // Separate login schemes are registered on macOS only.
  {
    build: "Preview on Linux",
    version: "0.1.11-preview.20261214.43",
    platform: "linux",
    origin: "loopy",
    callback: "loopy",
  },
] as const)(
  "$build receives its own browser sign-in at $callback:// and keeps its page on $origin://",
  ({ build, version, platform, origin, callback }) =>
    Effect.gen(function* () {
      const isDevelopment = origin === "loopy-dev";
      const openedLinks: string[] = [];
      const environment = DesktopEnvironment.DesktopEnvironment.of({
        stateDir: NodePath.join(tempDirectory, build),
        appDataDirectory: tempDirectory,
        isDevelopment,
        previewBuild: desktopPreviewBuild(version),
        platform,
      } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]);
      const electronApp = {
        setPath: () => Effect.void,
        requestSingleInstanceLock: Effect.succeed(true),
        on: (name: string, listener: (...args: unknown[]) => void) =>
          Effect.sync(() => void electron.app.on(name, listener)),
      } as unknown as ElectronApp.ElectronApp["Service"];
      const layerStartup = DesktopClerk.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            NodePathLayer.layerPosix,
            DesktopPreReadyFileSystem.layer,
            Layer.succeed(DesktopEnvironment.DesktopEnvironment, environment),
            Layer.succeed(ElectronApp.ElectronApp, electronApp),
            Layer.succeed(
              ElectronShell.ElectronShell,
              {} as unknown as ElectronShell.ElectronShell["Service"],
            ),
            Layer.succeed(ElectronWindow.ElectronWindow, {
              currentMainOrFirst: Effect.succeedNone,
            } as unknown as ElectronWindow.ElectronWindow["Service"]),
            Layer.succeed(
              DesktopWebLinks.DesktopWebLinks,
              DesktopWebLinks.DesktopWebLinks.of({
                receive: (url) => Effect.sync(() => void openedLinks.push(url)),
                setRendererReady: () => Effect.void,
              }),
            ),
          ),
        ),
        Layer.provideMerge(ElectronProtocol.layerSchemePrivileges),
      );

      yield* Effect.gen(function* () {
        yield* (yield* DesktopClerk.DesktopClerk).configure;

        assert.strictEqual(ElectronProtocol.getDesktopOrigin(isDevelopment), `${origin}://app`);
        for (const privilege of ["secure", "corsEnabled", "supportFetchAPI"]) {
          assert.include(
            electron.pageSchemes[privilege] ?? [],
            origin,
            `the page lost ${privilege}`,
          );
        }
        assert.deepStrictEqual(electron.claimedSchemes, [callback]);

        const redirectUrl = String(
          yield* Effect.promise(() => invokeFromPage("clerk:oauth-transport:get-redirect-url")),
        );
        assert.match(redirectUrl, new RegExp(`^${callback}://app/\\?__clerk_oauth_attempt=`));

        const signIn = invokeFromPage("clerk:oauth-transport:open", GOOGLE);
        const deliver = (url: string) => {
          const preventDefault = vi.fn();
          if (platform === "darwin") electron.app.emit("open-url", { preventDefault }, url);
          else electron.app.emit("second-instance", {}, ["loopy", url]);
          return preventDefault.mock.calls.length;
        };
        const returned = `${redirectUrl}&rotating_token_nonce=nonce`;
        for (const other of ["loopy", "loopy-preview", "loopy-dev"]) {
          if (other === callback) continue;
          assert.strictEqual(deliver(returned.replace(`${callback}:`, `${other}:`)), 0);
        }
        deliver(returned);
        assert.deepStrictEqual(yield* Effect.promise(() => signIn), { callbackUrl: returned });
        assert.deepStrictEqual(openedLinks, []);
      }).pipe(Effect.provide(layerStartup));
    }).pipe(
      Effect.scoped,
      Effect.ensuring(Effect.sync(() => void electron.app.removeAllListeners())),
    ),
);
