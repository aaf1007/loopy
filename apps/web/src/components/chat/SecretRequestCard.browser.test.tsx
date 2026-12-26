import { AuthProvidersManageScope, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  scopes: [] as ReadonlyArray<string>,
  answer: vi.fn<(request: unknown) => Promise<unknown>>(),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make({
    featureFlags: { secretProviders: true },
    secretRequestReferences: true,
    settings: {
      secretProviders: {
        personal: {
          kind: "one_password",
          label: "1Password",
          config: { account: "my.1password.com" },
        },
      },
    },
  });
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => config) as never },
  };
});
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (_environmentId, scope) => state.scopes.includes(scope),
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.answer) as never,
}));

import { SecretRequestCard } from "./SecretRequestCard";

const item = {
  id: "request",
  threadId: "thread",
  type: "secret_request",
  label: "OpenAI API key",
  reason: "The import script calls the OpenAI API.",
  secretStatus: "pending",
} as never;
const card = (
  <SecretRequestCard environmentId={EnvironmentId.make("server")} item={item} visibility="local" />
);

it("offers a secret provider only to a session that can manage providers", async () => {
  state.answer.mockResolvedValue(AsyncResult.success(undefined));
  state.scopes = [AuthProvidersManageScope];
  {
    await using screen = await render(card);
    await expect.element(screen.getByRole("combobox")).toBeVisible();
  }

  state.scopes = [];
  await using screen = await render(card);
  await screen.getByLabelText("OpenAI API key", { exact: true }).fill("typed-value");
  await expect.element(screen.getByRole("combobox")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Save securely" }).click();
  expect(state.answer).toHaveBeenCalledWith({
    environmentId: "server",
    input: {
      threadId: "thread",
      turnItemId: "request",
      answer: { type: "save", secret: "typed-value" },
    },
  });
});
