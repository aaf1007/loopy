import {
  DEFAULT_SERVER_SETTINGS,
  type ImplementationReviewBlocker,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  implementationReviewDestination,
  implementationReviewerBlocker,
  isImplementationReviewerCurrent,
  resolveImplementationReviewer,
  textGeneratorReviewDestination,
} from "./implementationReview.ts";
import { applyServerSettingsPatch } from "./serverSettings.ts";

const projectId = ProjectId.make("project");
const id = ProviderInstanceId.make;
const claude = { instanceId: id("claudeAgent"), model: "claude-opus-5-6" };

const settingsWith = (patch: ServerSettingsPatch = {}) =>
  applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    providerInstances: {
      [id("claude-work")]: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
      [id("codex-work")]: { driver: ProviderDriverKind.make("codex"), enabled: true },
    },
    textGenerators: {
      [id("anthropic")]: {
        kind: "anthropic",
        baseUrl: "https://proxy.test/v1",
        apiKey: "",
        enabled: true,
      },
      [id("openai")]: {
        kind: "openaiCompatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        enabled: true,
      },
      [id("router")]: {
        kind: "openaiCompatible",
        baseUrl: "https://router.test/v1",
        apiKey: "",
        enabled: true,
      },
      [id("off")]: {
        kind: "openaiCompatible",
        baseUrl: "https://off.test/v1",
        apiKey: "",
        enabled: false,
      },
    },
    ...patch,
  });

describe("implementationReviewerBlocker", () => {
  it.each<
    [
      implementer: string,
      implementerModel: string,
      reviewer: string,
      reviewerModel: string,
      ImplementationReviewBlocker | null,
    ]
  >([
    ["codex", "gpt-6.2", "claudeAgent", "claude-opus-5-6", null],
    ["codex", "gpt-6.2", "router", "meta/llama-5", null],
    ["claudeAgent", "claude-opus-5-6", "openai", "gpt-6.2", null],
    ["claudeAgent", "claude-opus-5-6", "claude-work", "claude-haiku-5-5", "same_provider"],
    ["claudeAgent", "claude-opus-5-6", "anthropic", "claude-haiku-5-5", "same_provider"],
    ["claudeAgent", "claude-opus-5-6", "router", "anthropic/claude-haiku-5-5", "same_provider"],
    ["codex", "gpt-6.2", "openai", "gpt-6.2", "same_provider"],
    ["codex", "gpt-6.2", "router", "openai/gpt-6.2", "same_provider"],
    ["codex", "gpt-6.2", "router", "openai/gpt-oss-120b", null],
    ["opencode", "anthropic/claude-opus-5-6", "claudeAgent", "claude-opus-5-6", "same_provider"],
    ["opencode", "google/gemini-4", "claudeAgent", "claude-opus-5-6", null],
    ["claudeAgent", "claude-opus-5-6", "codex", "gpt-6.2", "reviewer_unsupported"],
    ["claudeAgent", "claude-opus-5-6", "codex-work", "gpt-6.2", "reviewer_unsupported"],
    ["codex", "gpt-6.2", "deleted", "some-model", "reviewer_unsupported"],
    ["codex", "gpt-6.2", "off", "some-model", "reviewer_off"],
  ])("%s on %s reviewed by %s on %s: %s", (driver, model, reviewer, reviewerModel, expected) => {
    expect(
      implementationReviewerBlocker({
        settings: settingsWith(),
        projectId,
        reviewer: { instanceId: id(reviewer), model: reviewerModel },
        implementer: { driver: ProviderDriverKind.make(driver), instanceId: id(driver), model },
      }),
    ).toBe(expected);
  });

  it("respects a provider the project turned off", () => {
    const settings = settingsWith({
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [claude.instanceId]: { enabled: false } } },
      },
    });
    const blocker = (project: ProjectId | null) =>
      implementationReviewerBlocker({ settings, projectId: project, reviewer: claude });
    expect(blocker(projectId)).toBe("reviewer_off");
    expect(blocker(null)).toBeNull();
  });
});

describe("resolveImplementationReviewer", () => {
  it("is off until the project itself approves a reviewer", () => {
    expect(resolveImplementationReviewer(DEFAULT_SERVER_SETTINGS, projectId)).toBeNull();
    // Approving a machine-wide value would share projects the user never looked at.
    const environmentWide = settingsWith({ implementationReviewModelSelection: claude });
    expect(resolveImplementationReviewer(environmentWide, projectId)).toBeNull();

    const approved = settingsWith({
      projectSettingsOverrides: { [projectId]: { implementationReviewModelSelection: claude } },
    });
    expect(resolveImplementationReviewer(approved, projectId)).toEqual(claude);
    expect(resolveImplementationReviewer(approved, ProjectId.make("other"))).toBeNull();
    const off = applyServerSettingsPatch(approved, {
      projectSettingsOverrides: { [projectId]: { implementationReviewModelSelection: null } },
    });
    expect(resolveImplementationReviewer(off, projectId)).toBeNull();
  });
});

describe("implementationReviewDestination", () => {
  const destinationOf = (reviewer: string, patch?: ServerSettingsPatch) =>
    implementationReviewDestination(settingsWith(patch), id(reviewer));
  const generatorId = (baseUrl: string, kind: "anthropic" | "openaiCompatible" = "anthropic") =>
    textGeneratorReviewDestination({ kind, baseUrl }).id;
  const claudeWith = (config: unknown): ServerSettingsPatch => ({
    providerInstances: {
      [id("claude-work")]: {
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        config,
      },
    },
  });

  it("tells apart everything that changes where a text generator sends", () => {
    const approved = generatorId("https://router.test/v1");
    expect(generatorId("https://router.test/v1/")).toBe(approved);
    for (const moved of [
      "https://router.test/v2",
      "https://router.test/V1",
      "https://router.test:8443/v1",
      "http://router.test/v1",
      "https://router.test.evil.test/v1",
      "https://user@router.test/v1",
      "https://router.test/v1?key=1",
    ]) {
      expect(generatorId(moved), moved).not.toBe(approved);
    }
    expect(generatorId("https://router.test/v1", "openaiCompatible")).not.toBe(approved);
  });

  it("gives away only the host", () => {
    const address = textGeneratorReviewDestination({
      kind: "openaiCompatible",
      baseUrl: "https://user:password@router.test:8443/sk-secret/v1?token=abc",
    });
    expect(address).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{64}$/),
      host: "router.test:8443",
    });
  });

  it("binds a Claude account to its program and home folder", () => {
    const unconfigured = destinationOf("claudeAgent");
    expect(unconfigured?.host).toBe("api.anthropic.com");
    expect(
      destinationOf("claude-work", claudeWith({ binaryPath: " claude ", homePath: "" })),
    ).toEqual(unconfigured);
    const moved = [{ binaryPath: "/opt/claude" }, { homePath: "~/other" }].map(
      (config) => destinationOf("claude-work", claudeWith(config))?.id,
    );
    expect(new Set([unconfigured?.id, ...moved]).size).toBe(3);
  });

  it("is absent for a provider that cannot review", () => {
    expect(destinationOf("codex")).toBeNull();
    expect(destinationOf("deleted")).toBeNull();
  });

  it("holds an approval to the address it was given for", () => {
    const settings = settingsWith();
    const reviewer = {
      instanceId: id("router"),
      destination: generatorId("https://router.test/v1", "openaiCompatible"),
    };
    expect(isImplementationReviewerCurrent(settings, reviewer)).toBe(true);
    expect(isImplementationReviewerCurrent(settings, { instanceId: reviewer.instanceId })).toBe(
      false,
    );
    expect(isImplementationReviewerCurrent(settings, { ...reviewer, instanceId: id("off") })).toBe(
      false,
    );
    expect(
      isImplementationReviewerCurrent(
        applyServerSettingsPatch(settings, { textGenerators: { [reviewer.instanceId]: null } }),
        reviewer,
      ),
    ).toBe(false);
  });
});
