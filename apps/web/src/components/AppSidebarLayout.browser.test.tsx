import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { act, render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { PROJECT_PROFILES_KEY, PROJECT_PROFILE_WINDOW_KEY } from "../projectProfileStorage";
import { installCommandPaletteCommands } from "../shortcuts/commandPaletteCommands";
import { useUiStateStore } from "../uiStateStore";
import { CommandPalette } from "./CommandPalette";

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+b", command: "sidebar.toggle", when: "!terminalFocus" },
    { key: "mod+alt+r", command: "projectProfile.recent" },
    { key: "mod+alt+q", command: "projectProfile.next" },
    { key: "alt+tab", command: "projectProfile.next" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// The thread list needs live environments; the shortcut lives in the shell around it.
vi.mock(import("./Sidebar"), () => ({ default: (() => null) as never }));

import { AppSidebarLayout } from "./AppSidebarLayout";

describe("sidebar toggle shortcut", () => {
  it("leaves the key to a focused terminal when its rule excludes terminalFocus", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div data-terminal-owner="drawer">
          <textarea aria-label="Terminal input" />
        </div>
        <button type="button">Outside</button>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;

    await userEvent.click(screen.getByRole("textbox", { name: "Terminal input" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
  });
});

function seedProfiles() {
  const original = useUiStateStore.getState();
  const saved = localStorage.getItem(PROJECT_PROFILES_KEY);
  const session = sessionStorage.getItem(PROJECT_PROFILE_WINDOW_KEY);
  const { work, home } = projectProfileFixtures();
  localStorage.removeItem(PROJECT_PROFILES_KEY);
  useUiStateStore.setState({
    projectProfiles: [],
    activeProjectProfileId: null,
    recentProjectProfileIds: [null],
    sidebarProjectScopeKeys: [],
  });
  const dispatch = original.dispatchProjectProfile;
  dispatch({ type: "create", profile: work });
  dispatch({ type: "create", profile: home });
  dispatch({ type: "select", id: work.id });
  dispatch({ type: "select", id: home.id });
  return {
    work,
    home,
    dispatch,
    [Symbol.dispose]() {
      useUiStateStore.setState(original, true);
      if (saved === null) localStorage.removeItem(PROJECT_PROFILES_KEY);
      else localStorage.setItem(PROJECT_PROFILES_KEY, saved);
      if (session === null) sessionStorage.removeItem(PROJECT_PROFILE_WINDOW_KEY);
      else sessionStorage.setItem(PROJECT_PROFILE_WINDOW_KEY, session);
    },
  };
}

function pressKey(target: EventTarget, init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("project profile controls", () => {
  it("previews, cancels and commits recent choices from a remapped shortcut while collapsed", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    using profiles = seedProfiles();
    await using screen = await render(
      <CommandPalette>
        <AppSidebarLayout>
          <textarea aria-label="Draft" defaultValue="unsent" />
        </AppSidebarLayout>
      </CommandPalette>,
    );
    using commands = new DisposableStack();
    commands.defer(installCommandPaletteCommands(screen.router!));
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    if (wrapper.getAttribute("data-sidebar-state") !== "collapsed")
      await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
    const route = screen.router!.state.location.href;
    const recent = { key: "r", ctrlKey: true, altKey: true };
    const input = page.getByPlaceholder("Search profiles…");
    const option = (name: string) => page.getByRole("option", { name });
    const initial = useUiStateStore.getState().recentProjectProfileIds;
    expect(pressKey(document.body, recent)).toBe(true);
    await expect.element(input).toHaveFocus();
    await expect.element(option(profiles.work.name)).toHaveAttribute("data-active");
    expect(pressKey(input.element(), recent)).toBe(true);
    await expect.element(option("All projects")).toHaveAttribute("data-active");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(option(profiles.work.name)).toHaveAttribute("data-active");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toBeInTheDocument();
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.home.id);
    expect(useUiStateStore.getState().recentProjectProfileIds).toBe(initial);

    expect(pressKey(document.body, recent)).toBe(true);
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(input).not.toBeInTheDocument();
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.work.id);
    openCommandPalette({ query: "Switch profile" });
    await page
      .getByRole("option", { name: /^Switch profile/ })
      .first()
      .click();
    await expect.element(input).toHaveFocus();
    // Opened from the palette it is a submenu, so Escape goes back there instead of cancelling.
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByPlaceholder("Search commands, projects, and threads..."))
      .toHaveValue("Switch profile");
    await page
      .getByRole("option", { name: /^Switch profile/ })
      .first()
      .click();
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(option("All projects")).not.toHaveAttribute("data-active");
    // The click left the pointer mid-row, and only a real move counts as hovering.
    await option("All projects").hover({ position: { x: 4, y: 4 } });
    await expect.element(option("All projects")).toHaveAttribute("data-active");
    await input.fill("New thread");
    await expect.element(page.getByRole("option")).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect.element(input).toHaveFocus();
    await input.fill("pers");
    await expect.element(option(profiles.home.name)).toHaveAttribute("data-active");
    await userEvent.keyboard("{Enter}");
    await expect.element(input).not.toBeInTheDocument();
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.home.id);
    expect(screen.router!.state.location.href).toBe(route);
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
    await expect.element(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("unsent");
  });

  it("removes a deleted preview without navigating or selecting a stale row", async () => {
    using profiles = seedProfiles();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    openCommandPalette({ query: "Recent profiles" });
    await page
      .getByRole("option", { name: /^Recent profiles/ })
      .first()
      .click();
    const input = page.getByPlaceholder("Search profiles…");
    await expect.element(input).toHaveFocus();
    await expect
      .element(page.getByRole("option", { name: profiles.work.name }))
      .toHaveAttribute("data-active");
    await act(() => profiles.dispatch({ type: "delete", id: profiles.work.id }));
    await expect
      .element(page.getByRole("option", { name: profiles.work.name }))
      .not.toBeInTheDocument();
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.home.id);
    await userEvent.keyboard("{Enter}");
    await expect.element(input).toHaveFocus();
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.home.id);
    expect(useUiStateStore.getState().recentProjectProfileIds).not.toContain(profiles.work.id);
    await userEvent.keyboard("{Escape}");
    expect(useCommandPaletteStore.getState().open).toBe(false);
  });

  it("leaves composition, OS switching, dialogs, editors and terminals alone even with unconditional bindings", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    using profiles = seedProfiles();
    await using screen = await render(
      <CommandPalette>
        <textarea aria-label="Code" />
        <div data-terminal-owner="drawer" tabIndex={0} />
      </CommandPalette>,
    );
    using commands = new DisposableStack();
    commands.defer(installCommandPaletteCommands(screen.router!));
    const next = { key: "q", metaKey: true, altKey: true };
    expect(pressKey(document.body, { ...next, isComposing: true })).toBe(false);
    expect(pressKey(document.body, { ...next, keyCode: 229 })).toBe(false);
    expect(pressKey(document.body, { key: "Tab", altKey: true })).toBe(false);
    for (const selector of ["textarea", "[data-terminal-owner]"]) {
      const target = screen.container.querySelector<HTMLElement>(selector)!;
      target.focus();
      expect(pressKey(target, next)).toBe(false);
      target.blur();
    }
    const modal = screen.container.appendChild(document.createElement("dialog"));
    modal.showModal();
    expect(pressKey(modal, next)).toBe(false);
    modal.close();
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.home.id);
    expect(pressKey(document.body, next)).toBe(true);
    expect(useUiStateStore.getState().activeProjectProfileId).toBeNull();
  });

  it("claims only a dedicated horizontal swipe, once including momentum", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    using profiles = seedProfiles();
    await using screen = await render(
      <AppSidebarLayout>
        <div>Chat</div>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    if (wrapper.getAttribute("data-sidebar-state") === "collapsed")
      await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    const sidebar = screen.container.querySelector<HTMLElement>("[data-app-sidebar]")!;
    let time = 0;
    function wheel(target: Element, init: WheelEventInit = {}) {
      const event = new WheelEvent("wheel", {
        bubbles: true,
        composed: true,
        cancelable: true,
        deltaX: 160,
        shiftKey: true,
        ...init,
      });
      Object.defineProperty(event, "timeStamp", { value: time });
      time += 10;
      target.dispatchEvent(event);
      return event.defaultPrevented;
    }
    const scroller = sidebar.appendChild(document.createElement("div"));
    scroller.style.cssText = "width: 100px; overflow-x: auto";
    scroller.appendChild(document.createElement("div")).style.cssText =
      "height: 20px; width: 300px";
    expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
    expect(wheel(screen.getByText("Chat").element())).toBe(false);
    expect(wheel(scroller)).toBe(false);
    time += 500;
    expect(wheel(sidebar, { shiftKey: false })).toBe(false);
    time += 500;
    const modal = screen.container.appendChild(document.createElement("dialog"));
    modal.showModal();
    expect(wheel(sidebar)).toBe(false);
    modal.close();
    time += 500;
    expect(wheel(sidebar, { deltaY: 100 })).toBe(false);
    expect(wheel(sidebar)).toBe(false);
    time += 500;
    expect(wheel(sidebar, { deltaX: 50 })).toBe(true);
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.home.id);
    wheel(sidebar, { deltaX: 80 });
    wheel(sidebar);
    wheel(sidebar);
    expect(useUiStateStore.getState().activeProjectProfileId).toBeNull();
    time += 500;
    wheel(sidebar, { deltaX: -140 });
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(profiles.home.id);
    await act(() => {
      profiles.dispatch({ type: "delete", id: profiles.work.id });
      profiles.dispatch({ type: "delete", id: profiles.home.id });
    });
    time += 500;
    expect(wheel(sidebar)).toBe(false);
  });
});
