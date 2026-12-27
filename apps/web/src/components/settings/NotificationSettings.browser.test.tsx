import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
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
