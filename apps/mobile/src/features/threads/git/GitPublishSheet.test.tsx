import {
  EnvironmentId,
  ThreadId,
  SourceControlProviderKind,
  type SourceControlDiscoveryResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Pressable = {
  label: string;
  description?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

const state = vi.hoisted(() => ({
  discovery: null as unknown,
  offered: undefined as Record<string, boolean> | undefined,
  canWrite: true,
  focused: true,
  answer: null as unknown,
  requests: [] as unknown[],
  results: [] as unknown[],
  settings: [] as string[],
}));

const { Children, Button } = vi.hoisted(() => ({
  Children: ({
    header,
    children,
    footer,
  }: {
    header?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
  }) => [header, children, footer],
  Button: (props: Pressable) => (
    <button
      data-label={props.label}
      data-selected={props.selected}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.label}
      {props.description ? ` (${props.description})` : ""}
    </button>
  ),
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, View: Children }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, isFocused: () => state.focused }),
}));
vi.mock("../../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../../components/ui/Button", () => ({ Button }));
vi.mock("../../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));
vi.mock("../../../components/ui/FitSheet", () => ({ FitSheet: Children }));
vi.mock("../../../components/ui/FormSection", () => ({
  FormSection: Children,
  FormField: (props: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <button
      data-field={props.accessibilityLabel}
      data-value={props.value}
      onClick={(event) => props.onChangeText(event.currentTarget.dataset.next ?? "")}
    />
  ),
}));
vi.mock("../../../components/ui/ListActionRow", () => ({ ListActionRow: Button }));
vi.mock("../../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: Button }));
vi.mock("../../../components/ui/ListRow", () => ({ ListRow: Button }));
vi.mock("../../../components/ui/ListSection", () => ({ ListSection: Children }));
vi.mock("../../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    options: { value: string; label: string }[];
    onSelect: (value: string) => void;
  }) =>
    props.options.map(({ value, label }) => (
      <Button key={value} label={label} onPress={() => props.onSelect(value)} />
    )),
}));
vi.mock("../../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../../components/ui/SheetIntro", () => ({
  SheetIntro: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("../../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: async () => true }));
vi.mock("../../projects/SourceControlIcon", () => ({ SourceControlIcon: () => null }));
vi.mock("../../projects/suggestAppAccess", () => ({ suggestAppAccessForRemote: async () => {} }));
vi.mock("../../settings/settings-navigation", () => ({
  openSettings: (_navigation: unknown, page: string) => state.settings.push(page),
}));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({
    settings: { offeredSourceControlProviders: state.offered },
  }),
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentScope: () => state.canWrite,
  readEnvironmentScope: () => state.canWrite,
}));
vi.mock("../../../state/sourceControl", () => ({
  sourceControlEnvironment: { publishRepository: "publish", checkAppAccess: "access" },
}));
vi.mock("../../../state/vcs", () => ({
  vcsEnvironment: { init: "init" },
  vcsActionManager: {
    track: (_registry: unknown, _target: unknown, _operation: unknown, run: () => unknown) => run(),
  },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async (request: unknown) => {
    state.requests.push(request);
    return state.answer;
  },
}));
vi.mock("../../../state/use-selected-thread-git-state", () => ({
  useSelectedThreadGitState: () => ({
    gitOperationLabel: null,
    sourceControlDiscovery: { data: state.discovery, error: null },
  }),
}));
vi.mock("../../../state/use-selected-thread-worktree", () => ({
  useSelectedThreadWorktree: () => ({ selectedThreadCwd: "/repo" }),
}));
vi.mock("../../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({ selectedThread: { environmentId, id: threadId } }),
}));
vi.mock("../../../state/use-vcs-action-state", () => ({
  noteRepositoryGitAction: () => {},
  showGitActionResult: (result: unknown) => state.results.push(result),
}));

import { GitPublishSheet } from "./GitPublishSheet";

const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("thread");

function host(
  kind: string,
  status: "authenticated" | "unauthenticated",
  account: string | null,
): SourceControlDiscoveryResult["sourceControlProviders"][number] {
  return {
    kind: SourceControlProviderKind.make(kind),
    label: kind,
    status: "available",
    version: Option.none(),
    installHint: "",
    detail: Option.none(),
    auth: {
      status,
      account: Option.fromNullishOr(account),
      host: Option.none(),
      detail: Option.none(),
    },
  } as SourceControlDiscoveryResult["sourceControlProviders"][number];
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(state, {
    discovery: {
      versionControlSystems: [],
      sourceControlProviders: [
        host("github", "authenticated", "octo"),
        host("gitlab", "authenticated", "tanuki"),
        host("bitbucket", "unauthenticated", null),
      ],
    },
    offered: { gitlab: true, bitbucket: true },
    canWrite: true,
    focused: true,
    requests: [],
    results: [],
    settings: [],
    answer: AsyncResult.success({
      repository: {
        provider: "github",
        nameWithOwner: "octo/app",
        url: "https://github.com/octo/app",
        sshUrl: "git@github.com:octo/app.git",
      },
      remoteName: "origin",
      remoteUrl: "git@github.com:octo/app.git",
      branch: "main",
      status: "pushed",
    }),
  });
});

async function mount(repositoryCwd?: string) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <GitPublishSheet
        route={{ params: { environmentId, threadId, ...(repositoryCwd ? { repositoryCwd } : {}) } }}
      />,
    ),
  );
  const find = (selector: string) => {
    const element = container.querySelector<HTMLButtonElement>(selector);
    if (!element) throw new Error(`Missing ${selector} in ${container.textContent}`);
    return element;
  };
  return {
    container,
    button: (label: string) => find(`[data-label="${label}"]`),
    field: (label: string) => find(`[data-field="${label}"]`),
    press: (label: string) => act(async () => find(`[data-label="${label}"]`).click()),
    type: (label: string, value: string) =>
      act(async () => {
        const field = find(`[data-field="${label}"]`);
        field.dataset.next = value;
        field.click();
      }),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("publishes the thread's folder privately over SSH as origin by default", async () => {
  await using sheet = await mount();
  expect(sheet.field("Repository").dataset.value).toBe("octo/");
  expect(sheet.button("Publish").disabled).toBe(true);
  await sheet.type("Repository", "octo/app");
  await sheet.press("Publish");
  expect(state.requests).toEqual([
    {
      environmentId,
      input: {
        cwd: "/repo",
        provider: "github",
        repository: "octo/app",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      },
    },
  ]);
  expect(sheet.container.textContent).toContain("Repository published");
  expect(state.results).toEqual([]);
});

it("publishes a tracked repository with every choice changed", async () => {
  await using sheet = await mount("/repo/api");
  await sheet.type("Repository", "octo/api");
  await sheet.press("GitLab");
  expect(sheet.field("Repository").dataset.value).toBe("tanuki/");
  await sheet.type("Repository", "tanuki/group/api");
  await sheet.press("Public");
  await sheet.press("Advanced");
  await sheet.type("Remote", "upstream");
  await sheet.press("HTTPS");
  await sheet.press("Publish");
  expect(state.requests).toEqual([
    {
      environmentId,
      input: {
        cwd: "/repo/api",
        provider: "gitlab",
        repository: "tanuki/group/api",
        visibility: "public",
        remoteName: "upstream",
        protocol: "https",
      },
    },
  ]);
});

it("lists only offered hosts and sends one that needs setup to its settings", async () => {
  await using sheet = await mount();
  const hosts = [...sheet.container.querySelectorAll("[data-label]")].map(
    (element) => (element as HTMLElement).dataset.label,
  );
  expect(hosts.slice(0, 4)).toEqual(["GitHub", "GitLab", "Bitbucket", "Private"]);
  await sheet.press("Bitbucket");
  expect(state.settings).toEqual(["SettingsEnvironmentSourceControl"]);
  expect(sheet.button("GitHub").dataset.selected).toBe("true");
});

it("keeps the form and says why when publishing fails", async () => {
  state.answer = AsyncResult.failure(Cause.fail(new Error("Name already exists on this account")));
  await using sheet = await mount();
  await sheet.type("Repository", "octo/app");
  await sheet.press("Publish");
  expect(sheet.container.querySelector('[role="alert"]')?.textContent).toBe(
    "Publish failed\nName already exists on this account",
  );
  expect(sheet.field("Repository").dataset.value).toBe("octo/app");
  expect(sheet.button("Publish").disabled).toBe(false);
  expect(state.results).toEqual([]);
});

it("reports on the thread when the sheet was closed before publishing finished", async () => {
  await using sheet = await mount();
  await sheet.type("Repository", "octo/app");
  state.focused = false;
  await sheet.press("Publish");
  state.answer = AsyncResult.failure(Cause.fail(new Error("Push refused")));
  await using second = await mount();
  await second.type("Repository", "octo/app");
  await second.press("Publish");
  expect(state.results).toEqual([
    {
      threadRef: { environmentId, threadId },
      type: "success",
      title: "Repository published",
      description: "main is now live on GitHub.",
    },
    {
      threadRef: { environmentId, threadId },
      type: "error",
      title: "Publish failed",
      description: "Push refused",
    },
  ]);
});

it("does not publish without source control permission", async () => {
  state.canWrite = false;
  await using sheet = await mount();
  await sheet.type("Repository", "octo/app");
  expect(sheet.button("Publish").disabled).toBe(true);
});
