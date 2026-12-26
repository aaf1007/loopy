import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import type { ProjectProfile } from "@t3tools/client-runtime/state/project-profiles";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { useComposerDraftStore } from "../../composerDraftStore";
import { PROJECT_PROFILES_KEY } from "../../projectProfileStorage";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import {
  useConnectedEnvironmentIds,
  usePrimaryEnvironmentId,
  useIssuesSupported,
  usePullRequestsSupported,
} from "../../state/environments";
import { makeThreadFixture } from "../../test-fixtures";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadSidebarMinimumWidth } from "../threadSidebarWidth";
import { SidebarProvider } from "../ui/sidebar";
import { openProjectProfileEditor, projectProfileEditorAtom } from "./projectProfileEditorState";
import { SidebarChromeFooter } from "./SidebarChrome";

vi.mock("../../state/entities", { spy: true });
vi.mock("../../state/environments", { spy: true });
vi.mock("../workflows/useWorkflowEnvironmentIds", () => ({ useWorkflowsReachable: () => true }));

vi.mock("./useUpdateEverything", () => ({
  useUpdateEverything: () => ({
    hasUpdates: true,
    summary: "Update everything",
    version: null,
    providerCount: 0,
    rows: [],
    restarts: [],
  }),
}));
vi.mock("../ProviderUpdatesAction", () => ({ useCheckProviderUpdates: () => async () => {} }));

const { work, home, local, remote, app, projects, appKey, websiteKey } = projectProfileFixtures();
const approval = makeThreadFixture({
  environmentId: local,
  projectId: app.id,
  hasPendingApprovals: true,
});

function setup(profiles: readonly ProjectProfile[] = []) {
  const previous = useUiStateStore.getState();
  const drafts = useComposerDraftStore.getState();
  const stored = localStorage.getItem(PROJECT_PROFILES_KEY);
  vi.mocked(useIssuesSupported).mockReturnValue(true);
  vi.mocked(usePullRequestsSupported).mockReturnValue(true);
  vi.mocked(useProjects).mockReturnValue(projects);
  vi.mocked(useConnectedEnvironmentIds).mockReturnValue([local, remote]);
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(local);
  vi.mocked(useQuietThreadShells).mockReturnValue([approval]);
  localStorage.setItem(PROJECT_PROFILES_KEY, JSON.stringify(profiles));
  useUiStateStore.setState({
    projectProfiles: profiles,
    activeProjectProfileId: null,
    sidebarProjectScopeKeys: [],
  });
  return {
    [Symbol.dispose]() {
      appAtomRegistry.set(projectProfileEditorAtom, null);
      if (stored === null) localStorage.removeItem(PROJECT_PROFILES_KEY);
      else localStorage.setItem(PROJECT_PROFILES_KEY, stored);
      useUiStateStore.setState(previous, true);
      useComposerDraftStore.setState(drafts, true);
    },
  };
}

function Footer() {
  return (
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <div style={{ width: resolveThreadSidebarMinimumWidth(0) }}>
          <SidebarChromeFooter />
        </div>
      </SidebarProvider>
    </AppAtomRegistryProvider>
  );
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const menuItem = (name: string) => page.getByRole("menuitem", { name, exact: true });
const nameField = () => page.getByRole("textbox", { name: "Name" });
const state = useUiStateStore.getState;

it("keeps a single profile clickable at fractional zoom", async () => {
  using _setup = setup([work]);
  await using screen = await render(
    <div style={{ zoom: 1.1 }}>
      <Footer />
    </div>,
  );
  const profile = screen.getByRole("button", { name: "Loopy", exact: true }).element();
  const rect = profile.getBoundingClientRect();
  expect(
    profile.contains(
      document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
    ),
  ).toBe(true);
});

it("creates overlapping profiles from the utilities and +, validates names and cancels without saving", async () => {
  using _setup = setup();
  await using screen = await render(<Footer />);
  const create = screen.getByRole("button", { name: "New project profile" });
  await expect.element(button("All projects")).not.toBeInTheDocument();
  const utilities = [
    "Settings",
    "Pull requests",
    "Issues",
    "Workflows",
    "Usage",
    "New project profile",
    "Update everything",
  ];
  const top = button("Settings").element().getBoundingClientRect().top;
  for (const name of utilities) {
    const control = button(name).element();
    const rect = control.getBoundingClientRect();
    expect(rect.top).toBe(top);
    expect(
      control.contains(
        document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
      ),
    ).toBe(true);
  }
  await button("Update everything").click();
  await button("Cancel").click();
  await create.click();
  await nameField().fill("   ");
  await expect.element(button("Save")).toBeDisabled();
  await nameField().fill("Cancelled");
  await button("Cancel").click();
  expect(state().projectProfiles).toHaveLength(0);
  await create.click();
  await expect.element(nameField()).toHaveValue("");
  await nameField().fill("Loopy");
  await page.getByRole("checkbox", { name: "loopy" }).click();
  await page.getByRole("searchbox").fill("web");
  await expect.element(page.getByRole("checkbox", { name: "loopy" })).not.toBeInTheDocument();
  await page.getByRole("checkbox", { name: "website" }).click();
  await button("Save").click();
  await expect.element(button("Loopy")).toHaveAttribute("aria-pressed", "true");
  await create.click();
  await nameField().fill(" loOPY ");
  await expect.element(button("Save")).toBeDisabled();
  await nameField().fill("Labs");
  await page.getByRole("checkbox", { name: "website" }).click();
  await button("Save").click();
  await expect.element(button("Labs")).toHaveAttribute("aria-pressed", "true");
  expect(state().projectProfiles.map((profile) => profile.projectKeys)).toEqual([
    [appKey, websiteKey],
    [websiteKey],
  ]);
  await button("Loopy").click();
  expect(state().activeProjectProfileId).toBe(state().projectProfiles[0]?.id);
  await expect.element(button("Labs")).toHaveAttribute("aria-pressed", "false");
});

it("edits, reorders and removes profiles while retaining offline membership and the first-create action", async () => {
  using _setup = setup([work]);
  await using screen = await render(<Footer />);
  await act(() => openProjectProfileEditor({ projectKeys: [websiteKey, "offline"] }));
  await expect.element(page.getByRole("checkbox", { name: "website" })).toBeChecked();
  await nameField().fill("Home");
  await button("Save").click();
  await button("Project profiles").click();
  await button("More actions for Home").click();
  await menuItem("Move up").click();
  expect(state().projectProfiles[0]?.name).toBe("Home");
  await button("More actions for Home").click();
  await menuItem("Edit").click();
  await nameField().fill("Personal");
  await button("Rocket").click();
  await button("Teal").click();
  await page.getByRole("checkbox", { name: "loopy" }).click();
  await button("Save").click();
  expect(state().projectProfiles[0]).toMatchObject({
    name: "Personal",
    color: "teal",
    icon: "rocket",
    projectKeys: [websiteKey, "offline", appKey],
  });
  for (const name of ["Personal", "Loopy"]) {
    await button("Project profiles").click();
    await button("More actions for " + name).click();
    await menuItem("Remove profile").click();
    await expect
      .element(page.getByRole("alertdialog").getByText(/projects, conversations and drafts/))
      .toBeVisible();
    await button("Remove profile").click();
    expect(state().activeProjectProfileId).toBeNull();
  }
  await expect
    .element(screen.getByRole("group", { name: "Project profiles" }))
    .not.toBeInTheDocument();
  await expect.element(button("New project profile")).toBeVisible();
  expect(state().projectProfiles).toHaveLength(0);
});

it("keeps the narrow row usable and reveals a hidden approval without navigating or changing the draft", async () => {
  const profiles = Array.from({ length: 15 }, (_, index) => ({
    ...home,
    id: String(index),
    name: "Project " + index,
  }));
  using _setup = setup([work, ...profiles]);
  useComposerDraftStore.getState().setPrompt(scopeThreadRef(local, approval.id), "Unsent draft");
  const drafts = useComposerDraftStore.getState();
  await using screen = await render(<Footer />, { router: "/local/thread" });
  const group = screen.getByRole("group", { name: "Project profiles" });
  await button("Project profiles").click();
  await page
    .getByRole("dialog", { name: "Project profiles" })
    .getByRole("button", { name: "Project 14", exact: true })
    .click();
  const last = screen.getByRole("button", { name: "Project 14", exact: true });
  await expect.element(last).toHaveAttribute("aria-pressed", "true");
  await expect.element(group.getByRole("status")).toHaveTextContent("Project 14");
  const bounds = group.element().getBoundingClientRect();
  for (const control of [last, button("All projects"), button("New project profile")]) {
    const rect = control.element().getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(bounds.left);
    expect(rect.right).toBeLessThanOrEqual(bounds.right);
    expect(
      control
        .element()
        .contains(
          document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
        ),
    ).toBe(true);
  }
  await expect.element(button("Loopy")).toHaveAttribute("aria-description", "Waiting for approval");
  await expect.element(last).not.toHaveAttribute("aria-description");
  await button("Project profiles").click();
  await page.getByRole("button", { name: /Loopy.*Waiting for approval/ }).click();
  expect(state().activeProjectProfileId).toBe(work.id);
  button("All projects").element().focus();
  await userEvent.keyboard("{Enter}");
  expect(state().activeProjectProfileId).toBeNull();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(last).toHaveFocus();
  await expect.element(last).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(button("All projects")).toHaveFocus();
  expect(state().activeProjectProfileId).toBeNull();
  expect(screen.router?.state.location.pathname).toBe("/local/thread");
  expect(useComposerDraftStore.getState()).toBe(drafts);
});

it("closes one layer of the switcher and the editor per Escape", async () => {
  using _setup = setup([work]);
  await using _screen = await render(<Footer />);
  const strayEscape = (init: KeyboardEventInit) =>
    act(() =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }),
      ),
    );
  const switcher = page.getByRole("dialog", { name: "Project profiles" });
  await button("Project profiles").click();
  await button("More actions for Loopy").click();
  await expect.element(menuItem("Edit")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(menuItem("Edit")).not.toBeInTheDocument();
  await expect.element(button("More actions for Loopy")).toHaveFocus();
  await strayEscape({ repeat: true });
  await expect.element(switcher).toHaveAttribute("data-open");
  await userEvent.keyboard("{Escape}");
  await expect.element(switcher).not.toBeInTheDocument();

  await act(() => openProjectProfileEditor({ profile: work }));
  await nameField().fill("Draft");
  const search = page.getByRole("searchbox", { name: "Search projects" });
  await search.fill("web");
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    await strayEscape(init);
    await expect.element(search).toHaveValue("web");
  }
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await strayEscape({ repeat: true });
  await expect.element(nameField()).toHaveValue("Draft");
  await userEvent.keyboard("{Escape}");
  await expect.element(nameField()).not.toBeInTheDocument();
});
