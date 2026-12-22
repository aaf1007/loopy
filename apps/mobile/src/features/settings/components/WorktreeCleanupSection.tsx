import type { ServerSettingsPatch, WorktreeCleanupRules } from "@t3tools/contracts";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { managedSettingReason, type ScopedMobileSettingsTarget } from "../settings-scoped-server";
import { SettingsSection } from "./SettingsSection";
import { SettingsSwitchRow } from "./SettingsSwitchRow";
import { keepWhenText } from "./storageCleanupText";

const SWITCH_RULES = [
  {
    key: "worktreeOnDelete",
    icon: "trash",
    label: msg("Delete worktrees with deleted threads"),
    description: msg(
      "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.",
    ),
  },
  {
    key: "worktreeOnMerge",
    icon: "arrow.triangle.branch",
    label: msg("Delete merged worktrees"),
    description: msg(
      "Remove worktrees whose pull request is merged and whose commits are included in the default branch.",
    ),
  },
  {
    key: "worktreeUnchanged",
    icon: "circle.dashed",
    label: msg("Delete unchanged worktrees"),
    description: msg("Remove worktrees with no commits beyond the default branch."),
  },
] as const satisfies readonly {
  readonly key: keyof WorktreeCleanupRules;
  readonly icon: ComponentProps<typeof SettingsSwitchRow>["icon"];
  readonly label: string;
  readonly description: string;
}[];

/**
 * Each machine's automatic worktree cleanup. Saving a number of days can start a cleanup at once,
 * so those rules are shown here and changed on web, which has a draft for them.
 */
export function WorktreeCleanupSection(props: {
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly disabled: boolean;
  readonly onChange: (patch: ServerSettingsPatch) => void;
}) {
  const { targets, disabled, onChange } = props;
  const gt = useGT();
  const messages = useMessages();
  const supports = (
    capability: "storageCleanup" | "storageCleanupRun" | "settledWorktreeCleanup",
  ) =>
    targets.every(
      ({ environment }) => environment.serverConfig.environment.capabilities[capability] === true,
    );
  const [first, ...others] = targets.map(({ settings }) => resolveWorktreeCleanup(settings, null));
  if (first === undefined) return null;
  if (!supports("storageCleanup")) {
    return (
      <SettingsSection title={gt("Cleanup")}>
        <Text className="p-4 text-sm text-foreground-muted">
          {gt(
            "Update the selected environments to use storage cleanup, or choose a machine that supports it.",
          )}
        </Text>
      </SettingsSection>
    );
  }
  const isMixed = (key: keyof WorktreeCleanupRules) =>
    others.some((rules) => rules[key] !== first[key]);
  const days = (key: "worktreeAfterDays" | "worktreeSettledAfterDays") => {
    if (isMixed(key)) return gt("Mixed");
    const count = first[key];
    return count === null
      ? gt("Off")
      : gt("{count, plural, one {{count} day} other {{count} days}}", { count });
  };

  return (
    <SettingsSection
      title={gt("Cleanup")}
      footer={gt("Change the days and which local changes are kept on web or desktop.")}
    >
      {SWITCH_RULES.map(({ key, icon, label, description }, index) => {
        const managed = managedSettingReason(
          targets,
          ["worktreeCleanup", `storageCleanup.${key}`],
          messages,
        );
        const subtitle = messages(description);
        return (
          <View key={key} className={index > 0 ? "border-t border-border-subtle" : undefined}>
            <SettingsSwitchRow
              icon={icon}
              label={messages(label)}
              subtitle={
                managed === undefined
                  ? subtitle
                  : gt("{subtitle} {reason}", { subtitle, reason: managed })
              }
              value={isMixed(key) ? null : first[key]}
              disabled={disabled || managed !== undefined}
              onValueChange={(value) => onChange({ storageCleanup: { [key]: value } })}
            />
          </View>
        );
      })}
      <ValueRow
        icon="clock"
        label={gt("Delete inactive worktrees")}
        description={gt(
          "Remove worktrees after their threads have been inactive for this many days. Branches and thread history are kept.",
        )}
        detail={days("worktreeAfterDays")}
      />
      {supports("settledWorktreeCleanup") ? (
        <ValueRow
          icon="checkmark.circle"
          label={gt("Delete settled worktrees")}
          description={gt(
            "Remove worktrees this many days after their thread settles. Set 0 days to remove them at the next cleanup. Branches and thread history are kept.",
          )}
          detail={days("worktreeSettledAfterDays")}
        />
      ) : null}
      {supports("storageCleanupRun") ? (
        <ValueRow
          icon="doc.text"
          label={gt("Keep worktrees with local changes")}
          description={
            isMixed("worktreeKeepWhen")
              ? gt("Mixed")
              : keepWhenText(first.worktreeKeepWhen, messages)
          }
        />
      ) : null}
    </SettingsSection>
  );
}

function ValueRow(
  props: Pick<ComponentProps<typeof ListRowLayout>, "icon" | "label" | "description" | "detail">,
) {
  return (
    <View
      accessible
      accessibilityLabel={[props.label, props.detail, props.description].filter(Boolean).join(", ")}
      className="border-t border-border-subtle"
    >
      <ListRowLayout {...props} />
    </View>
  );
}
