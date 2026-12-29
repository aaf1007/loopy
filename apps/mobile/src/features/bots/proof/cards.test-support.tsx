import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { BotError, EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vite-plus/test";

export const environmentId = EnvironmentId.make("host");

type Access = { connected: boolean; allowed: boolean; learning?: boolean };
const accessAtom = Atom.make<Access>({ connected: true, allowed: true });

/** A host command whose answers the test settles by hand. */
export function hostCommand<A = object>(label: string) {
  const calls: Array<{
    input: unknown;
    succeed: (value: A) => Promise<void>;
    refuse: () => Promise<void>;
  }> = [];
  return {
    calls,
    label,
    permissionAtom: () => Atom.make((get) => get(accessAtom).allowed),
    run: (_registry: AtomRegistry.AtomRegistry, request: { input: unknown }) =>
      Effect.callback<A, BotError>((resume) => {
        calls.push({
          input: request.input,
          succeed: (value) => act(async () => resume(Effect.succeed(value))),
          refuse: () =>
            act(async () =>
              resume(
                Effect.fail(new BotError({ code: "conflict", message: "Changed elsewhere." })),
              ),
            ),
        });
      }),
  };
}

export const presentationMock = {
  useEnvironmentPresentation: () => ({
    presentation: {
      entry: { enabled: true },
      serverConfig: {
        environment: { capabilities: { learnedChecks: useAtomValue(accessAtom).learning } },
      },
      connection: { phase: useAtomValue(accessAtom).connected ? "connected" : "reconnecting" },
    },
  }),
};

type Children = { children?: ReactNode };
export const reactNativeMock = {
  ActivityIndicator: () => null,
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  Platform: { OS: "ios" },
  Pressable: ({
    children,
    accessibilityLabel,
    accessibilityState,
    disabled,
    onPress,
  }: Children & {
    accessibilityLabel?: string;
    accessibilityState?: { expanded?: boolean; selected?: boolean };
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      aria-expanded={accessibilityState?.expanded}
      aria-pressed={accessibilityState?.selected}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Text: ({
    children,
    accessibilityLiveRegion,
  }: Children & { accessibilityLiveRegion?: string }) => (
    <span role={accessibilityLiveRegion && "status"}>{children}</span>
  ),
  View: ({ children, accessibilityLabel }: Children & { accessibilityLabel?: string }) => (
    <div aria-label={accessibilityLabel}>{children}</div>
  ),
};

export const expoImageMock = {
  Image: (props: {
    accessibilityLabel?: string;
    source: { uri: string };
    onLoad?: () => void;
    onError?: () => void;
  }) => (
    <img
      alt={props.accessibilityLabel}
      src={props.source.uri}
      onLoad={props.onLoad}
      onError={props.onError}
    />
  ),
};

export function mount(element: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const registry = AtomRegistry.make();
  const root = createRoot(container);
  const rerender = (next: ReactNode) =>
    act(() => root.render(<RegistryContext value={registry}>{next}</RegistryContext>));
  rerender(element);
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find(
      (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === name,
    );
  return {
    rerender,
    button,
    buttons: () =>
      [...container.querySelectorAll("button")].map(
        (candidate) => candidate.getAttribute("aria-label") ?? candidate.textContent,
      ),
    labels: () =>
      [...container.querySelectorAll("[aria-label]")].map((node) =>
        node.getAttribute("aria-label"),
      ),
    image: (name: string) => container.querySelector<HTMLImageElement>(`img[alt="${name}"]`),
    status: () => container.querySelector('[role="status"]')?.textContent,
    text: () => container.textContent ?? "",
    tap: (name: string, times = 1) =>
      act(async () => {
        const target = button(name);
        if (!target) throw new Error(`No button named ${name}`);
        for (let index = 0; index < times; index += 1) target.click();
      }),
    setAccess: (access: Partial<Access>) =>
      act(() => registry.set(accessAtom, { ...registry.get(accessAtom), ...access })),
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
      vi.unstubAllGlobals();
    },
  };
}
