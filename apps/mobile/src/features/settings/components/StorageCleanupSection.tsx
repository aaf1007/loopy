import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { CLIENT_GUARDED_RPC_SCOPES, type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import {
  activeWorktreeCleanupRules,
  hasStorageCleanupRules,
} from "@t3tools/shared/projectSettings";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentsWithScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { SettingsTarget } from "../settings-environment-filter";
import { SettingsSection } from "./SettingsSection";
import { keepWhenText, lastCleanupReport, lastCleanupText } from "./storageCleanupText";

/** Runs the cleanup rules that are on, and shows what each environment's last run did. */
export function StorageCleanupSection(props: { readonly environments: readonly SettingsTarget[] }) {
  const gt = useGT();
  const messages = useMessages();
  const runCleanup = useAtomCommand(serverEnvironment.runStorageCleanup);
  const [pending, setPending] = useState(false);
  const supported = props.environments.filter(
    ({ serverConfig }) => serverConfig.environment.capabilities.storageCleanupRun === true,
  );
  const permitted = useEnvironmentsWithScope(
    supported,
    CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.serverRunStorageCleanup],
  );
  if (supported.length === 0) return null;

  const withRules = supported.filter(({ serverConfig }) =>
    hasStorageCleanupRules(serverConfig.settings),
  );
  const runnable = withRules.filter(({ environmentId }) => permitted.has(environmentId));

  const deleteNow = async () => {
    setPending(true);
    const outcomes = await Promise.all(
      runnable.map(async ({ environmentId, label }) => {
        const result = await runCleanup({ environmentId, input: {} });
        if (result._tag === "Success") {
          const failed = result.value.entries.find((entry) => entry.outcome === "failed");
          return failed ? { label, reason: failed.reason } : null;
        }
        if (isAtomCommandInterrupted(result)) return null;
        const error = squashAtomCommandFailure(result);
        return { label, reason: error instanceof Error ? error.message : String(error) };
      }),
    );
    setPending(false);
    const failures = outcomes.filter((outcome) => outcome !== null);
    if (failures.length === 0) return;
    Dialog.alert(
      gt("Cleanup failed on {label}", { label: failures.map(({ label }) => label).join(", ") }),
      failures
        .map(({ label, reason }) => (failures.length > 1 ? `${label}: ${reason}` : reason))
        .join("\n\n"),
    );
  };
  const confirmDelete = () => {
    const rules = runnable.flatMap(({ serverConfig }) =>
      activeWorktreeCleanupRules(serverConfig.settings),
    );
    const keepWhen = new Set(rules.map(({ worktreeKeepWhen }) => worktreeKeepWhen));
    // Those folders have no repository, so every file in them counts as untracked.
    const deletesFoldersWithoutProject = rules.some(
      (rule) =>
        rule.worktreeKeepWhen === "tracked-changes" &&
        (rule.worktreeOnDelete ||
          rule.worktreeAfterDays !== null ||
          rule.worktreeSettledAfterDays !== null),
    );
    Dialog.confirm({
      title: gt("Run cleanup on {environments}?", {
        environments: runnable.map(({ label }) => label).join(", "),
      }),
      message: [
        gt(
          "The cleanup rules that are on decide what is deleted. Branches and thread history are kept.",
        ),
        ...(keepWhen.size > 0
          ? [
              [
                gt("Keep worktrees with local changes"),
                ...[...keepWhen].map((value) => keepWhenText(value, messages)),
              ].join("\n"),
            ]
          : []),
        ...(deletesFoldersWithoutProject
          ? [
              gt(
                "Folders of threads without a project can be deleted with all their files, which cannot be recovered.",
              ),
            ]
          : []),
      ].join("\n\n"),
      confirmText: gt("Delete now"),
      destructive: true,
      onConfirm: () => void deleteNow(),
    });
  };

  return (
    <SettingsSection title={gt("Cleanup")}>
      <ListActionRow
        icon="trash"
        label={gt("Delete now")}
        description={withRules.length === 0 ? gt("Turn on a cleanup rule to use this.") : undefined}
        tone="danger"
        loading={pending}
        disabled={runnable.length === 0}
        onPress={confirmDelete}
      />
      {supported.map(({ environmentId, label }) => (
        <View key={environmentId} className="border-t border-border-subtle">
          <LastCleanupRow
            environmentId={environmentId}
            label={supported.length > 1 ? label : gt("Last run")}
          />
        </View>
      ))}
    </SettingsSection>
  );
}

function LastCleanupRow(props: { readonly environmentId: EnvironmentId; readonly label: string }) {
  const { environmentId, label } = props;
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const query = useAtomValue(serverEnvironment.storageCleanupReport({ environmentId, input: {} }));
  const report = lastCleanupReport(query);
  const description = lastCleanupText(query, messages, locale);
  if (report === null) {
    return (
      <View accessible accessibilityLabel={`${label}, ${description}`}>
        <ListRowLayout icon="clock" label={label} description={description} />
      </View>
    );
  }
  return (
    <ListRow
      icon="clock"
      label={label}
      description={description}
      detail={
        report.counts.failed > 0
          ? gt("{removed} removed, {kept} kept, {failed} failed", report.counts)
          : gt("{removed} removed, {kept} kept", report.counts)
      }
      onPress={() => navigation.navigate("SettingsStorageCleanup", { environmentId })}
    />
  );
}
