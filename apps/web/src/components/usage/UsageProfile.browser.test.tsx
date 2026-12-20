import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { projectUsageFixture } from "@t3tools/client-runtime/state/usage-fixture";
import { ProjectId, RunId, type UsageSummaryInput } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import type { EnvironmentUsageStatus } from "../../state/usage";
import { makeThreadFixture } from "../../test-fixtures";
import { useUiStateStore } from "../../uiStateStore";
import { UsagePage } from "./UsagePage";
import { UsageProfileReport } from "./UsageProfile";
import { readUsagePagePreferences, saveUsagePagePreferences } from "./usagePagePreferences";

const { app, work, home } = projectProfileFixtures();
const answer = projectUsageFixture(app.environmentId);
const project = { ...app, id: ProjectId.make("same-local-id") };
const thread = makeThreadFixture({
  environmentId: app.environmentId,
  projectId: project.id,
  title: "Permitted source",
  latestRun: {
    runId: RunId.make("test"),
    status: "running",
    startedAt: "2026-08-01T03:00:00Z",
    completedAt: null,
    requestedAt: null,
    assistantMessageId: null,
  },
});
const projects = [project];
const threads = [thread];
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => projects,
  useQuietThreadShells: () => threads,
}));
vi.mock(import("~/state/presentation"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      presentationsAtom: Atom.make(
        new Map([
          [
            "local",
            {
              entry: { target: { label: "Workstation" } },
              connection: { phase: "connected" },
              serverConfig: null,
            },
          ],
        ]),
      ) as never,
    },
  };
});
vi.mock(import("~/state/session"), async (original) => {
  const actual = await original();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { projectUsageFixture } = await import("@t3tools/client-runtime/state/usage-fixture");
  const session = Atom.make(AsyncResult.success(projectUsageFixture("local").session));
  return {
    ...actual,
    environmentSession: {
      ...actual.environmentSession,
      sessionStateAtom: (() => session) as never,
    },
  };
});

function summaryFor({ input }: { input: UsageSummaryInput }) {
  const { summary } = answer;
  const first = summary.buckets[0]!;
  const second = { ...first, model: "very-long-model-name".repeat(5) };
  return Atom.make(
    AsyncResult.success({
      ...summary,
      projectUsage: input.includeProjectUsage ? summary.projectUsage : undefined,
      buckets: input.resolution === "hour" ? [first] : [...summary.buckets, second],
    }),
  );
}
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      usageSummary: ((input: Parameters<typeof summaryFor>[0]) => summaryFor(input)) as never,
    },
  };
});

it("selects a saved profile with the keyboard, narrows by model and period, then restores ordinary Usage", async () => {
  const previous = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(375, 780);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height),
  };
  const state = useUiStateStore.getState();
  const preferences = readUsagePagePreferences();
  using _reset = {
    [Symbol.dispose]() {
      state.dispatchProjectProfile({ type: "delete", id: work.id });
      state.dispatchProjectProfile({ type: "delete", id: home.id });
      useUiStateStore.setState(state);
      saveUsagePagePreferences(preferences);
    },
  };
  state.dispatchProjectProfile({
    type: "create",
    profile: { ...work, projectKeys: [work.projectKeys[0]!] },
  });
  state.dispatchProjectProfile({ type: "create", profile: home });
  state.dispatchProjectProfile({ type: "select", id: home.id });
  saveUsagePagePreferences({ metric: "cost", windowDays: 7 });
  await using _screen = await render(<UsagePage />, { router: "/usage" });
  await expect.element(page.getByText("$2.50", { exact: true }).first()).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Profile" });
  picker.element().focus();
  await userEvent.keyboard("{Enter}{ArrowDown}{Enter}");
  await expect
    .element(page.getByRole("definition").getByText("$2.00", { exact: true }))
    .toBeVisible();
  expect(readUsagePagePreferences().profileId).toBe(work.id);
  expect(useUiStateStore.getState().activeProjectProfileId).toBe(home.id);
  const report = page.getByText("Project sources").element().closest("section")!;
  const header = page
    .getByRole("navigation", { name: "Usage breadcrumb" })
    .element()
    .closest("header")!;
  expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth);
  expect(report.scrollWidth).toBeLessThanOrEqual(report.clientWidth);
  await page.getByRole("button", { name: "Codex · orbit" }).click();
  await expect
    .element(page.getByRole("definition").getByText("$1.00", { exact: true }))
    .toBeVisible();
  await page.getByText("Project sources").click();
  await expect.element(page.getByText("loopy · Workstation")).toBeVisible();
  await page.getByRole("button", { name: "All models" }).click();
  await page.getByRole("combobox", { name: "Usage period" }).click();
  await page.getByRole("option", { name: "Past 24h" }).click();
  await expect
    .element(page.getByRole("definition").getByText("$1.00", { exact: true }))
    .toBeVisible();
  await page.getByRole("combobox", { name: "Usage period" }).click();
  await page.getByRole("option", { name: "7 days" }).click();
  await expect
    .element(page.getByRole("definition").getByText("$2.00", { exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "All projects" }).click();
  await expect.element(page.getByText("$2.50", { exact: true }).first()).toBeVisible();
  await expect.element(page.getByText("Breakdown")).toBeVisible();
  expect(readUsagePagePreferences()).toEqual({ metric: "cost", windowDays: 7 });
  picker.element().focus();
  await userEvent.keyboard("{Enter}{ArrowDown}{Enter}");
  await expect.element(page.getByText("Project sources")).toBeVisible();
  await act(() => state.dispatchProjectProfile({ type: "delete", id: work.id }));
  expect(readUsagePagePreferences().profileId).toBe(work.id);
  expect(useUiStateStore.getState().projectProfiles.map(({ id }) => id)).toEqual([home.id]);
  await expect.element(page.getByText(/Profile unavailable/)).toBeVisible();
  expect(page.getByText("Breakdown").elements()).toHaveLength(0);
  await page.getByRole("button", { name: "All projects" }).click();
  await expect.element(page.getByText("Breakdown")).toBeVisible();
  expect(useUiStateStore.getState().activeProjectProfileId).toBe(home.id);
});

it("keeps the profile scoped during loading, errors, unsupported history and loss of access", async () => {
  const base = {
    ...answer,
    canReadDiagnostics: true,
    isPending: false,
    isConnected: true,
    error: null,
  };
  function report(changes: Partial<EnvironmentUsageStatus>) {
    return (
      <UsageProfileReport
        profile={{ ...work, projectKeys: [work.projectKeys[0]!] }}
        environments={[{ ...base, ...changes }]}
        window={answer.summary}
        metric="cost"
        hiddenProviders={new Set()}
      />
    );
  }
  await using screen = await render(report({ isPending: true, summary: null }));
  await expect.element(screen.getByText("Scanning…")).toBeVisible();
  await screen.rerender(report({ error: "failure", summary: null }));
  await expect.element(screen.getByText(/Refresh to retry/)).toBeVisible();
  await screen.rerender(report({ summary: { ...answer.summary, buckets: [] } }));
  await expect.element(screen.getByText(/No attributed usage/)).toBeVisible();
  await screen.rerender(
    report({ summary: { ...answer.summary, buckets: [answer.summary.buckets[1]!] } }),
  );
  await expect.element(screen.getByText("Unsupported")).toBeVisible();
  await screen.getByText("Source conversations").click();
  await expect
    .element(screen.getByRole("link", { name: /Permitted source/ }))
    .toHaveAttribute("href", "/local/thread-test");
  await screen.rerender(report({ session: undefined }));
  await expect.element(screen.getByText(/No projects available/)).toBeVisible();
  expect(screen.container.textContent).not.toContain("Permitted source");
  expect(screen.container.textContent).not.toContain("$0.00");
  const bucket = answer.summary.buckets[0]!;
  for (const costSource of ["unpriced", "providerReported"] as const) {
    await screen.rerender(
      report({
        summary: {
          ...answer.summary,
          buckets: [
            {
              ...bucket,
              projectShares: [{ ...bucket.projectShares![0]!, costSource, costUsd: 0 }],
            },
          ],
        },
      }),
    );
    const cost = costSource === "unpriced" ? "Unpriced" : "$0.00";
    await expect
      .element(screen.getByRole("definition").getByText(cost, { exact: true }))
      .toBeVisible();
  }
  const translations = await getTranslationsSnapshot("fr");
  await screen.rerender(
    <GTProvider locale="fr" translations={translations}>
      {report({})}
    </GTProvider>,
  );
  await expect.element(screen.getByText("Sans attribution")).toBeVisible();
  await expect.element(screen.getByText("Tâches terminées")).toBeVisible();
});
