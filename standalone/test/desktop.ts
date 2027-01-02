import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { _electron, type Page } from "playwright-core";

const cwd = import.meta.dirname + "/..";

export async function startApp(root: string, models?: string) {
  const profile = NodePath.join(root, "profile");
  const home = NodePath.join(root, "home");
  await Promise.all([
    NodeFSP.mkdir(profile, { recursive: true }),
    NodeFSP.mkdir(home, { recursive: true }),
  ]);
  const binary = process.env.LOOPY_TEST_APP;
  const app = await _electron.launch({
    cwd,
    executablePath: binary || (NodeModule.createRequire(import.meta.url)("electron") as string),
    args: [
      ...(binary ? [] : ["."]),
      "--user-data-dir=" + profile,
      "--loopy-hidden",
      "--use-mock-keychain",
    ],
    env: {
      ...(models ? { OLLAMA_MODELS: models } : {}),
      HOME: home,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      TMPDIR: root,
      LANG: "en_CA.UTF-8",
    },
    timeout: 15_000,
  });
  const errors: string[] = [];
  try {
    NodeAssert.equal(
      await NodeFSP.realpath(await app.evaluate(({ app }) => app.getPath("userData"))),
      await NodeFSP.realpath(profile),
    );
    await app.evaluate(({ shell }) => {
      const calls: string[] = [];
      const listeners: ((url: string) => void)[] = [];
      shell.openExternal = async (url) => {
        const next = listeners.shift();
        if (next) next(url);
        else calls.push(url);
      };
      Object.assign(globalThis, {
        nextURL: () =>
          calls.length
            ? Promise.resolve(calls.shift())
            : new Promise<string>((resolve) => listeners.push(resolve)),
      });
    });
    const page = await app.firstWindow({ timeout: 10000 });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text().slice(0, 220));
    });
    page.setDefaultTimeout(12000);
    await page.locator(".app").waitFor();
    return {
      app,
      page,
      profile,
      nextURL: () =>
        app.evaluate(() => (globalThis as unknown as { nextURL(): Promise<string> }).nextURL()),
      resize: (size: [number, number]) =>
        app.evaluate(({ BrowserWindow }, [width, height]) => {
          BrowserWindow.getAllWindows()[0]!.setSize(width, height);
        }, size),
      async close() {
        await app.close();
        NodeAssert.deepEqual(errors, []);
      },
    };
  } catch (error) {
    console.error(errors);
    await app.close();
    throw error;
  }
}
export async function proof(page: Page, name: string) {
  if (process.env.LOOPY_TEST_PROOFS) {
    await page.screenshot({
      path: NodePath.join(process.env.LOOPY_TEST_PROOFS, name + ".png"),
      scale: "css",
    });
  }
  NodeAssert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
}
