import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { readNotificationFocusId, setNotificationFocus } from "../../notificationFocus";
import { useUiStateStore } from "../../uiStateStore";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { NotificationSettings } from "./NotificationSettings";

vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  SettingsRow: ({ control, resetAction }) => (
    <div>
      {resetAction}
      {control}
    </div>
  ),
}));

const updateSettings = vi.hoisted(() => vi.fn());
vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: ((selector: never) => useClientSettings(selector)) as never,
  useUpdateScopedSettings: () => updateSettings,
}));

it("enables, changes and turns off profile focus independently of disabled notifications", async () => {
  using cleanup = new DisposableStack();
  cleanup.defer(() => {
    setNotificationFocus(null);
  });
  const { work, home } = projectProfileFixtures();
  const dispatch = useUiStateStore.getState().dispatchProjectProfile;
  await using screen = await render(<NotificationSettings />);
  const focus = screen.getByRole("combobox", { name: "Profile focus" });
  await expect.element(focus).toBeDisabled();
  for (const profile of [work, home]) {
    dispatch({ type: "create", profile });
    cleanup.defer(() => dispatch({ type: "delete", id: profile.id }));
  }
  await expect.element(focus).toBeEnabled();
  await expect.element(focus).toHaveTextContent("Off");
  await focus.click();
  await page.getByRole("option", { name: work.name }).click();
  expect(readNotificationFocusId()).toBe(work.id);
  dispatch({ type: "rename", id: work.id, name: "Studio" });
  await expect.element(focus).toHaveTextContent("Studio");
  await focus.click();
  await page.getByRole("option", { name: home.name }).click();
  expect(readNotificationFocusId()).toBe(home.id);
  await focus.click();
  await expect.element(page.getByRole("option", { name: home.name })).toHaveFocus();
  await userEvent.keyboard("{ArrowUp}{ArrowUp}");
  await expect.element(page.getByRole("option", { name: "Off" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(focus).toHaveTextContent("Off");
  expect(readNotificationFocusId()).toBeNull();
  expect(updateSettings).not.toHaveBeenCalled();
});

it("turns single thread states off and on from the keyboard and resets them together", async () => {
  using cleanup = new DisposableStack();
  cleanup.defer(__resetClientSettingsPersistenceForTests);
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  updateSettings.mockReset().mockImplementation(updateClientSettings);
  const allOn = DEFAULT_CLIENT_SETTINGS.notificationStates;
  await using screen = await render(<NotificationSettings />);
  const reset = screen.getByRole("button", { name: "Reset Notify me about to default" });
  await expect.element(reset).not.toBeInTheDocument();

  screen.getByRole("button", { name: "Notify me about: 6 of 6 on" }).element().focus();
  await userEvent.keyboard("{Enter}");
  const completions = page.getByRole("menuitemcheckbox", { name: "Completions" });
  await expect.element(completions).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(completions).not.toBeChecked();
  await page.getByRole("menuitemcheckbox", { name: "Guest requests" }).click();
  expect(getClientSettings().notificationStates).toEqual({
    ...allOn,
    completion: false,
    request: false,
  });
  await completions.click();
  await expect.element(completions).toBeChecked();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(screen.getByRole("button", { name: "Notify me about: 5 of 6 on" }))
    .toHaveFocus();

  await reset.click();
  expect(getClientSettings().notificationStates).toEqual(allOn);
  await expect.element(reset).not.toBeInTheDocument();
});
