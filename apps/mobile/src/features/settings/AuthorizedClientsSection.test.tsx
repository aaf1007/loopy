import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthAccessSnapshot,
  type AuthClientSession,
  type AuthPairingLink,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type AlertButton = { readonly text: string; readonly onPress?: () => void };

const { Children, Button, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  Button: (props: {
    label: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel ?? props.label}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
  mocks: {
    nowMs: 0,
    scopes: new Set<string>(),
    access: { data: null, error: null } as { data: unknown; error: string | null },
    config: {} as unknown,
    subscribed: vi.fn(),
    alert: vi.fn<(title: string, message: string, buttons?: readonly AlertButton[]) => void>(),
    commands: {
      revokePairingLink: vi.fn(),
      revokeClient: vi.fn(),
      revokeOtherClients: vi.fn(),
      updateSettings: vi.fn(),
    },
  },
}));

vi.mock("react-native", () => ({
  View: ({
    children,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
  }) =>
    accessibilityLabel === undefined ? (
      children
    ) : (
      <div aria-label={accessibilityLabel}>{children}</div>
    ),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => mocks.config }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Button", () => ({ Button }));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: Button }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: ({ footer, children }: { footer?: string; children: ReactNode }) => (
    <section>
      {children}
      {footer}
    </section>
  ),
}));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => mocks.nowMs }));
vi.mock("../../state/auth", () => ({
  authEnvironment: {
    accessChanges: mocks.subscribed,
    revokePairingLink: "revokePairingLink",
    revokeClient: "revokeClient",
    revokeOtherClients: "revokeOtherClients",
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { configValueAtom: () => null, updateSettings: "updateSettings" },
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => mocks.access }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (_id: string, scope: string) => mocks.scopes.has(scope),
  readEnvironmentScope: (_id: string, scope: string) => mocks.scopes.has(scope),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (name: keyof typeof mocks.commands) => mocks.commands[name],
}));

import { AuthorizedClientsSection } from "./AuthorizedClientsSection";

const environmentId = EnvironmentId.make("host");
const NOW = Date.UTC(2026, 9, 28, 16, 0);
const at = (minutes: number) => DateTime.makeUnsafe(NOW + minutes * 60_000);

const client = (sessionId: string, label: string, overrides: Partial<AuthClientSession> = {}) =>
  ({
    sessionId,
    subject: "paired",
    scopes: [],
    method: "bearer-access-token",
    client: { label, deviceType: "mobile", os: "iOS", ipAddress: "10.0.0.2" },
    issuedAt: at(-60),
    expiresAt: at(60),
    lastConnectedAt: null,
    connected: false,
    current: false,
    ...overrides,
  }) as AuthClientSession;

const link = (id: string, overrides: Partial<AuthPairingLink> = {}) =>
  ({
    id,
    scopes: [],
    subject: "paired",
    createdAt: at(-1),
    expiresAt: at(5),
    ...overrides,
  }) as AuthPairingLink;

let root: Root;
let container: HTMLDivElement;
let shown = 0;

/** Mounts afresh: the mocked hooks do not re-render the section when their values change. */
function show(snapshot: Partial<AuthAccessSnapshot> | null, connected = true) {
  mocks.access = {
    data: snapshot && {
      type: "snapshot",
      payload: { pairingLinks: [], clientSessions: [], connectDevices: [], ...snapshot },
    },
    error: null,
  };
  act(() =>
    root.render(
      <AuthorizedClientsSection
        key={++shown}
        environmentId={environmentId}
        connected={connected}
      />,
    ),
  );
}

const rows = () =>
  [...container.querySelectorAll("div[aria-label]")].map((row) => row.getAttribute("aria-label"));
const buttons = () =>
  [...container.querySelectorAll("button")].map((entry) => entry.getAttribute("aria-label"));
const press = (label: string) =>
  act(async () => container.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!.click());
const answers = () => mocks.alert.mock.lastCall![2]!.map((entry) => entry.text);
const answer = (text: string) =>
  act(async () => mocks.alert.mock.lastCall![2]!.find((entry) => entry.text === text)!.onPress!());

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.nowMs = NOW;
  mocks.scopes = new Set([AuthAccessReadScope, AuthAccessWriteScope]);
  mocks.config = { settings: { requireConnectDeviceApproval: true } };
  mocks.subscribed.mockReset();
  mocks.alert.mockReset();
  for (const command of Object.values(mocks.commands)) {
    command.mockReset().mockResolvedValue(AsyncResult.success({ revoked: true }));
  }
});

afterEach(() => act(() => root.unmount()));

describe("AuthorizedClientsSection", () => {
  it("asks for nothing while disconnected or without permission to see clients", () => {
    show({ clientSessions: [client("a", "iPad")] }, false);
    expect(container.innerHTML).toBe("");
    mocks.scopes = new Set([AuthAccessWriteScope]);
    show({ clientSessions: [client("a", "iPad")] });
    expect(container.innerHTML).toBe("");
    expect(mocks.subscribed).not.toHaveBeenCalled();
  });

  it("lists this device first and never offers to revoke it", () => {
    show({
      clientSessions: [
        client("old", "Old Mac"),
        client("live", "Work Mac", { connected: true }),
        client("me", "My phone", { current: true, connected: true }),
      ],
      pairingLinks: [link("link")],
    });
    expect(rows()).toEqual([
      expect.stringMatching(/^Pairing link, Expires /),
      "My phone, This device, iOS · 10.0.0.2, Connected",
      "Work Mac, iOS · 10.0.0.2, Connected",
      "Old Mac, iOS · 10.0.0.2, Not connected yet.",
    ]);
    expect(buttons()).toEqual([
      "Revoke Pairing link",
      "Revoke Work Mac",
      "Revoke Old Mac",
      "Revoke others",
    ]);
  });

  it("leaves out expired links and devices waiting for approval, and shows no ids", () => {
    show({
      clientSessions: [client("session-id-1", "iPad")],
      pairingLinks: [
        link("expired-id", { expiresAt: at(0) }),
        link("waiting-id", { connectDeviceRequest: { verificationCode: "K7QM-2XFD" } }),
        link("usable-id", { label: "For Sam" }),
      ],
    });
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain("For Sam");
    expect(container.innerHTML).not.toMatch(/-id|K7QM/);
  });

  it("revokes only after the question is answered, and says when it failed", async () => {
    mocks.commands.revokeClient.mockResolvedValue(
      AsyncResult.failure(Cause.fail(new Error("The host said no."))),
    );
    show({ clientSessions: [client("a", "iPad")], pairingLinks: [link("b")] });
    await press("Revoke iPad");
    expect(mocks.alert.mock.lastCall![0]).toBe("Revoke iPad?");
    expect(answers()).toEqual(["Cancel", "Revoke"]);
    expect(mocks.commands.revokeClient).not.toHaveBeenCalled();
    await answer("Revoke");
    expect(mocks.commands.revokeClient).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { sessionId: "a" },
    });
    expect(mocks.alert).toHaveBeenLastCalledWith(
      "Could not revoke client access",
      "The host said no.",
    );

    await press("Revoke Pairing link");
    await answer("Revoke");
    expect(mocks.commands.revokePairingLink).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { id: "b" },
    });
  });

  it("revokes the others, but not when permission was lost while the question was open", async () => {
    show({ clientSessions: [client("a", "iPad")] });
    await press("Revoke others");
    await answer("Revoke");
    expect(mocks.commands.revokeOtherClients).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: null,
    });

    await press("Revoke others");
    mocks.scopes = new Set([AuthAccessReadScope]);
    await answer("Revoke");
    expect(mocks.commands.revokeOtherClients).toHaveBeenCalledOnce();
    show({ clientSessions: [client("a", "iPad")] });
    expect(rows()).toHaveLength(1);
    expect(buttons()).toEqual([]);
    expect(container.textContent).toContain("cannot revoke them");
  });

  it("says how each kind of client can come back", async () => {
    show({
      clientSessions: [client("a", "iPad"), client("c", "Pixel", { subject: "cloud-connect" })],
    });
    await press("Revoke iPad");
    expect(mocks.alert.mock.lastCall![1]).toContain("need a new pairing link");
    await press("Revoke Pixel");
    expect(mocks.alert.mock.lastCall![1]).toBe(
      "The device has to be approved here before it can connect again.",
    );
    expect(answers()).toEqual(["Cancel", "Revoke"]);
  });

  describe("a Loopy Connect device while new devices need no approval", () => {
    const connectClient = client("c", "iPad", { subject: "cloud-connect" });
    const REQUIRE = "Require approval and revoke";

    beforeEach(() => {
      mocks.config = { settings: { requireConnectDeviceApproval: false } };
    });

    it("offers to require approval first, and revokes only once that is saved", async () => {
      show({ clientSessions: [connectClient] });
      await press("Revoke iPad");
      expect(mocks.alert.mock.lastCall![1]).toContain("can connect again on its own");
      mocks.commands.updateSettings.mockResolvedValueOnce(
        AsyncResult.failure(Cause.fail(new Error("Offline."))),
      );
      await answer(REQUIRE);
      expect(mocks.alert).toHaveBeenLastCalledWith("Could not save settings", "Offline.");
      expect(mocks.commands.revokeClient).not.toHaveBeenCalled();

      await press("Revoke iPad");
      await answer(REQUIRE);
      expect(mocks.commands.updateSettings).toHaveBeenLastCalledWith({
        environmentId,
        input: { patch: { requireConnectDeviceApproval: true } },
      });
      expect(mocks.commands.revokeClient).toHaveBeenCalledOnce();
    });

    it("still warns, without the offer, on a host that has no approval or locks it", async () => {
      show({ clientSessions: [connectClient], connectDevices: undefined } as never);
      await press("Revoke iPad");
      expect(mocks.alert.mock.lastCall![1]).toContain("can connect again on its own");
      expect(answers()).toEqual(["Cancel", "Revoke"]);

      mocks.config = {
        settings: { requireConnectDeviceApproval: false },
        managedPolicy: { organization: "Acme", lockedSettings: ["requireConnectDeviceApproval"] },
      };
      show({ clientSessions: [connectClient] });
      await press("Revoke iPad");
      expect(answers()).toEqual(["Cancel", "Revoke"]);
    });
  });
});
