import { sha256 } from "@noble/hashes/sha2";
import {
  type ClaudeSettings,
  type ImplementationReviewBlocker,
  type ImplementationReviewer,
  type ProjectId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  resolveTextGenerationSelectionEnabled,
  type ServerSettings,
  type TextGeneratorConfig,
  textGeneratorForSelection,
} from "@t3tools/contracts";
import * as Hex from "effect/encoding/Hex";

/**
 * Coding agents that can prove a run had no tools and that the requested model answered. Codex
 * keeps `exec` and agent spawning on for its current models, so it cannot review yet.
 */
const REVIEWING_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent"]);

const DRIVER_COMPANIES: Readonly<Record<string, string>> = {
  claudeAgent: "anthropic",
  codex: "openai",
  grok: "xai",
};

const HOST_COMPANIES: ReadonlyArray<readonly [host: RegExp, company: string]> = [
  [/(?:^|\.)anthropic\.com$/, "anthropic"],
  [/(?:^|\.)openai\.(?:com|azure\.com)$/, "openai"],
  [/(?:^|\.)x\.ai$/, "xai"],
];

const MODEL_COMPANIES: ReadonlyArray<readonly [model: RegExp, company: string]> = [
  [/claude/i, "anthropic"],
  [/(?:^|[/.])(?:gpt-(?!oss)|chatgpt|o\d|codex)/i, "openai"],
  [/grok/i, "xai"],
];

const companyOf = (table: ReadonlyArray<readonly [RegExp, string]>, value: string | undefined) =>
  value === undefined ? undefined : table.find(([pattern]) => pattern.test(value))?.[1];

/** Where a reviewer sends a change. */
export interface ImplementationReviewDestination {
  /** Differs whenever any part of the address does, without giving the address away. */
  readonly id: string;
  /** The only part of the address to show: a path can hold a credential. */
  readonly host: string;
}

const destination = (host: string, ...identity: ReadonlyArray<string>) => ({
  id: Hex.encode(sha256(new TextEncoder().encode(JSON.stringify(identity)))),
  host,
});

export const textGeneratorReviewDestination = ({
  kind,
  baseUrl,
}: Pick<TextGeneratorConfig, "kind" | "baseUrl">): ImplementationReviewDestination =>
  // A request drops trailing slashes too, so they name the same address.
  destination(URL.parse(baseUrl)?.host ?? "", kind, baseUrl.replace(/\/+$/, ""));

/** A sealed Claude run refuses every address but Anthropic's, so the program and account differ. */
export const claudeReviewDestination = (
  config: Partial<Pick<ClaudeSettings, "binaryPath" | "homePath">>,
): ImplementationReviewDestination =>
  destination(
    "api.anthropic.com",
    "claudeAgent",
    config.binaryPath?.trim() || "claude",
    config.homePath?.trim() ?? "",
  );

type ReviewSettings = Pick<
  ServerSettings,
  "providerInstances" | "projectSettingsOverrides" | "textGenerators"
>;

/** The reviewer this project's own settings approve. An environment-wide value approves nothing. */
export function resolveImplementationReviewer(
  settings: Pick<ServerSettings, "projectSettingsOverrides">,
  projectId: ProjectId,
): ImplementationReviewer | null {
  return settings.projectSettingsOverrides[projectId]?.implementationReviewModelSelection ?? null;
}

/** What an instance id names. A text generator takes precedence, as it does when text is sent. */
function reviewingInstance(
  settings: Pick<ServerSettings, "providerInstances" | "textGenerators">,
  instanceId: ProviderInstanceId,
) {
  const instance = Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]
    : undefined;
  return {
    generator: textGeneratorForSelection(settings, instanceId),
    // An unconfigured default instance is named after its driver.
    driver: instance?.driver ?? (instanceId as string),
    config: instance?.config,
  };
}

/** Where this instance would send a change now, or null when it cannot review. */
export function implementationReviewDestination(
  settings: Pick<ServerSettings, "providerInstances" | "textGenerators">,
  instanceId: ProviderInstanceId,
): ImplementationReviewDestination | null {
  const { generator, driver, config } = reviewingInstance(settings, instanceId);
  if (generator !== undefined) return textGeneratorReviewDestination(generator);
  return REVIEWING_DRIVERS.has(driver)
    ? claudeReviewDestination((config ?? {}) as Partial<ClaudeSettings>)
    : null;
}

/** Whether the address a user approved is still the one this reviewer sends to. */
export const isImplementationReviewerCurrent = (
  settings: Pick<ServerSettings, "providerInstances" | "textGenerators">,
  reviewer: Pick<ImplementationReviewer, "instanceId" | "destination">,
) =>
  reviewer.destination !== undefined &&
  reviewer.destination === implementationReviewDestination(settings, reviewer.instanceId)?.id;

/**
 * Why a provider and model cannot review this implementer's work, or null when they can. Says
 * nothing about approval: that is `isImplementationReviewerCurrent`.
 */
export function implementationReviewerBlocker(input: {
  readonly settings: ReviewSettings;
  readonly projectId: ProjectId | null;
  readonly reviewer: { readonly instanceId: ProviderInstanceId; readonly model?: string };
  /** Omit to ask only whether the reviewer could ever review. */
  readonly implementer?: {
    readonly driver: ProviderDriverKind;
    readonly instanceId: ProviderInstanceId;
    readonly model: string | null;
  };
}): ImplementationReviewBlocker | null {
  const { settings, projectId, reviewer, implementer } = input;
  const { generator, driver } = reviewingInstance(settings, reviewer.instanceId);
  if (generator === undefined && !REVIEWING_DRIVERS.has(driver)) return "reviewer_unsupported";
  if (!resolveTextGenerationSelectionEnabled(settings, projectId, reviewer.instanceId)) {
    return "reviewer_off";
  }
  if (implementer === undefined) return null;
  const reviewerCompanies =
    generator === undefined
      ? [DRIVER_COMPANIES[driver]]
      : [
          generator.kind === "anthropic"
            ? "anthropic"
            : companyOf(HOST_COMPANIES, URL.parse(generator.baseUrl)?.hostname),
          companyOf(MODEL_COMPANIES, reviewer.model),
        ];
  const implementerCompanies = [
    DRIVER_COMPANIES[implementer.driver] ??
      companyOf(MODEL_COMPANIES, implementer.model ?? undefined),
  ];
  return reviewer.instanceId === implementer.instanceId ||
    reviewerCompanies.some(
      (company) => company !== undefined && implementerCompanies.includes(company),
    )
    ? "same_provider"
    : null;
}
