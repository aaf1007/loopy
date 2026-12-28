import { WS_METHODS } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { T3_HOME } from "../e2e.config.ts";
import { test, WEB, runPromise, rpcClient } from "./t3.ts";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(T3_HOME, "userdata/settings.json");
  const original = yield* fs.readFileString(file);
  const record = Schema.Record(Schema.String, Schema.Unknown);
  const settings = yield* Schema.decodeEffect(Schema.fromJsonString(record))(original);
  const providers = yield* Schema.decodeUnknownEffect(record)(settings.providerInstances);
  const homePath = path.join(T3_HOME, "bin/google-fixture");
  const binaryPath = path.join(homePath, "codex.mjs");
  const log = path.join(homePath, "reads.txt");
  yield* fs.makeDirectory(homePath, { recursive: true });
  yield* fs.writeFileString(log, "");
  const switched = path.join(homePath, "switched");
  yield* fs.remove(switched, { force: true });
  yield* fs.copyFile(path.join(import.meta.dirname, "fixtures/google-brief.mjs"), binaryPath);
  yield* fs.chmod(binaryPath, 0o755);
  const codex = { driver: "codex", enabled: true, config: { binaryPath, homePath } };
  const updated = { ...settings, providerInstances: { ...providers, codex } };
  yield* fs.writeFileString(
    file,
    yield* Schema.encodeEffect(Schema.fromJsonString(record))(updated),
  );
  return {
    switchAccount: fs.writeFileString(switched, ""),
    reads: fs.readFileString(log).pipe(Effect.map((value) => value.split("\n").filter(Boolean))),
    restore: fs.writeFileString(file, original),
  };
});

test(
  "Home reads the selected Google fixtures, saves a reply here and removes it from view on disconnect",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const box = (name: RegExp) => screen.getByRole("checkbox", name);
    const project = await t3.project("Delivery");
    const notes = await t3.thread({
      project,
      title: "Check receipts",
      messages: ["Prepare for review"],
    });
    const use = <A, E>(
      call: (rpc: Effect.Success<ReturnType<typeof rpcClient>>) => Effect.Effect<A, E>,
    ) =>
      runPromise(Effect.flatMap(rpcClient(T3_HOME, app.baseUrl ?? ""), call).pipe(Effect.scoped));
    const bot = await use((rpc) =>
      rpc[WS_METHODS.botsWrite]({
        type: "create",
        profile: {
          name: "Loopy Mail",
          avatar: "Sunny",
          modelSelection: null,
          soul: "Prepare a brief.",
          memoryMode: "manual",
          grants: [],
          enabled: true,
        },
      }),
    );
    const data = await runPromise(fixture);
    try {
      await browser.setViewport({ width: 1280, height: 900 });
      await t3.open(notes);
      await button("Open Loopy Mail Home").click();
      await button("Chat tools").click();
      await button("Brief me").click();
      await button("Chat tools").click();
      await box(/Delivery/).click();
      expect(await runPromise(data.reads)).toEqual([]);
      await button("Check Google access").click();
      await box(/Gmail Inbox.*alex@example.invalid/).click();
      await box(/Primary Google Calendar.*alex@example.invalid/).click();
      await expect(button("Run once")).toBeDisabled();
      await app.screenshot("select");
      await button("Connect selected").click();
      await button("Disconnect Gmail").waitFor();
      await expect(box(/Delivery/)).toBeChecked();
      await expect(button("Run once")).toBeEnabled();
      await app.screenshot("connected");
      const profiles = ["gmail.get_profile", "google_calendar.get_profile"];
      expect(new Set(await runPromise(data.reads))).toEqual(new Set(profiles));
      await button("Run once").click();
      await screen.getByText("Shipping review", { exact: true }).first().waitFor();
      await screen.getByText("Receipt question", { exact: true }).first().click();
      const reply = screen.getByRole("textbox", "Private reply");
      const text = "I’ll review the new receipt before our meeting.";
      await reply.fill(text);
      await app.screenshot("reply");
      await button("Keep").click();
      await screen.getByText("Kept on this host").waitFor();
      await browser.setViewport({ width: 390, height: 844 });
      await button("Refresh").click();
      await expect(button("Refresh")).toBeEnabled();
      await expect(reply).toHaveValue(text);
      await expect(button("Chat tools")).toHaveAttribute("aria-expanded", "false");
      await app.screenshot("kept-narrow");
      const before = (await runPromise(data.reads)).length;
      await runPromise(data.switchAccount);
      await button("Refresh").click();
      await screen
        .getByText(/Access denied/)
        .first()
        .waitFor();
      await expect(reply).toHaveCount(0);
      const requested = (await runPromise(data.reads)).slice(before);
      expect(requested.length).toBeGreaterThan(0);
      expect(requested.every((tool) => profiles.includes(tool))).toBe(true);
      await app.screenshot("account-changed");
      await button("Change sources").click();
      await button("Disconnect Gmail").click();
      await expect(button("Disconnect Gmail")).toHaveCount(0);
      await expect(reply).toHaveCount(0);
      await expect(screen.getByText("Receipt question", { exact: true })).toHaveCount(0);
      await button("Disconnect Google Calendar").click();
      await expect(button("Disconnect Google Calendar")).toHaveCount(0);
      expect(new Set(await runPromise(data.reads))).toEqual(
        new Set([...profiles, "gmail.search_emails", "google_calendar.search_events"]),
      );
      await app.screenshot("disconnected");
    } finally {
      await runPromise(data.restore);
      await use((rpc) => rpc[WS_METHODS.botsWrite]({ type: "enable", ...bot, enabled: false }));
    }
  },
);
