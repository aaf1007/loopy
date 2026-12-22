import type { ScheduledTask } from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { describeSchedule, formatNextScheduledTaskRun } from "../scheduledTaskPresentation";

export function ScheduledTaskRow(props: {
  readonly task: ScheduledTask;
  /** The environment's time zone, which fixed-time schedules run in. */
  readonly timeZone: string | undefined;
  readonly now: number;
  readonly separated: boolean;
  /** Turns off every action except opening the task. */
  readonly disabled: boolean;
  readonly runDisabled?: boolean;
  readonly onEdit: () => void;
  readonly onToggle: () => void;
  readonly onRun: () => void;
  readonly onOpenThread?: () => void;
  readonly onDelete?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { task, disabled } = props;
  const schedule = describeSchedule(task, props.timeZone, m, locale);
  const handlers: Record<string, (() => void) | undefined> = {
    edit: props.onEdit,
    thread: props.onOpenThread,
    toggle: props.onToggle,
    run: props.onRun,
    delete: props.onDelete,
  };

  return (
    <View
      className={
        props.separated
          ? "flex-row items-start gap-1 border-t border-border-subtle px-4 py-3"
          : "flex-row items-start gap-1 px-4 py-3"
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Edit {title}", { title: task.title })}
        onPress={props.onEdit}
        className="min-w-0 flex-1 gap-1 active:opacity-70"
      >
        <Text textRole="body" className="text-foreground" numberOfLines={1}>
          {task.title}
        </Text>
        <Text className="text-sm text-foreground-muted" numberOfLines={2}>
          {!task.enabled
            ? gt("{schedule} · Paused", { schedule })
            : task.nextRunAt
              ? gt("{schedule} · {nextRun}", {
                  schedule,
                  nextRun: formatNextScheduledTaskRun(task.nextRunAt, props.now, m),
                })
              : schedule}
        </Text>
        {task.blockedByPolicy ? (
          <Text className="text-sm text-foreground-muted" numberOfLines={2}>
            {task.blockedByPolicy}
          </Text>
        ) : null}
        {task.lastRunError ? (
          <Text className="text-sm text-danger-foreground" numberOfLines={2}>
            <T>
              Last run failed: <Var>{task.lastRunError}</Var>
            </T>
          </Text>
        ) : null}
      </Pressable>
      <Menu
        actions={[
          { id: "edit", title: gt("Edit") },
          ...(props.onOpenThread ? [{ id: "thread", title: gt("Open thread") }] : []),
          {
            id: "toggle",
            title: task.enabled ? gt("Pause") : gt("Resume"),
            attributes: { disabled },
          },
          // Webhook tasks need a request from their URL.
          ...(task.schedule.type === "webhook"
            ? []
            : [
                {
                  id: "run",
                  title: gt("Run now"),
                  attributes: { disabled: disabled || props.runDisabled === true },
                },
              ]),
          ...(props.onDelete
            ? [{ id: "delete", title: gt("Delete"), attributes: { destructive: true, disabled } }]
            : []),
        ]}
        onPressAction={({ nativeEvent }) => handlers[nativeEvent.event]?.()}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Actions for {title}", { title: task.title })}
          className="h-11 w-11 items-center justify-center"
        >
          <SymbolView
            name="ellipsis"
            size={18}
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </Pressable>
      </Menu>
    </View>
  );
}
