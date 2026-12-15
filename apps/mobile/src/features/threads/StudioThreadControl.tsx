import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  listStudioChoices,
  studioThreadRun,
  workflowRunState,
} from "@t3tools/client-runtime/workflows";
import {
  selectedStudioId,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type StudioSummary,
  type StudioChoice,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

type Props = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly enabled: boolean;
  readonly contentMaxWidth: number | undefined;
};

export function StudioThreadControl({
  environmentId,
  threadId,
  projectId,
  enabled,
  contentMaxWidth,
}: Props) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const input = { projectId, threadId };
  const { data: prefs } = useEnvironmentQuery(
    serverEnvironment.studioPreferences({ environmentId, input }),
  );
  const canChoose = useAtomValue(serverEnvironment.studioChoose.permissionAtom(environmentId));
  const choose = useAtomCommand(serverEnvironment.studioChoose, { reportFailure: false });
  const list = useAtomCommand(serverEnvironment.studioList, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<readonly StudioSummary[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const selected = prefs && selectedStudioId(prefs);
  const visible =
    !!prefs &&
    (prefs.hasWorkflows || !!selected || prefs.hasRuns || prefs.choice.type !== "default");
  const live = useEnvironmentQuery(
    visible && enabled && (selected || prefs?.hasRuns)
      ? serverEnvironment.workflowsLive({ environmentId, input: { studioThread: input } })
      : null,
  );
  if (!visible) return null;
  const active = studioThreadRun(live.data, input);
  const state = active && workflowRunState(active, m);
  const unavailable = !!selected && (!prefs.effective || prefs.effective.archived);
  const none = gt("No workflow");
  const title = gt("Choose workflow");
  const label = unavailable
    ? gt("Workflow unavailable")
    : (prefs.effective?.name ?? (prefs.choice.type === "none" ? none : gt("Workflow")));

  async function show() {
    const id = ++generation.current;
    setItems(null);
    setError("");
    setOpen(true);
    const result = await listStudioChoices(async (after) => {
      const page = await list({ environmentId, input: { projectId, ...(after ? { after } : {}) } });
      return page._tag === "Success" && id === generation.current ? page.value : null;
    });
    if (id !== generation.current) return;
    if (!result) setError(gt("Could not load workflows."));
    setItems(result);
  }
  function close() {
    generation.current++;
    setOpen(false);
  }
  async function save(choice: StudioChoice) {
    if (saving || !canChoose) return;
    setSaving(true);
    const result = await choose({ environmentId, input: { ...input, choice } });
    setSaving(false);
    if (result._tag === "Success") {
      close();
      return;
    }
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt("Could not change the workflow."));
  }
  const rows: { choice: StudioChoice; label: string }[] = [
    { choice: { type: "default" }, label: gt("Use project default") },
    { choice: { type: "none" }, label: none },
    ...(items ?? []).map((item) => ({
      choice: { type: "workflow" as const, id: item.id },
      label: item.name,
    })),
  ];
  return (
    <View className="w-full self-center px-4" style={{ maxWidth: contentMaxWidth }}>
      <View className="min-w-0 flex-row items-center justify-between gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityValue={{ text: label }}
          className="min-h-11 min-w-0 shrink flex-row items-center gap-1.5 px-1"
          onPress={() => void show()}
        >
          <SymbolView
            name="arrow.triangle.branch"
            size={14}
            tintColorClassName="accent-foreground-muted"
          />
          <Text
            className={
              unavailable
                ? "shrink font-t3-medium text-sm text-danger-foreground"
                : "shrink font-t3-medium text-sm text-foreground"
            }
            numberOfLines={1}
          >
            {label}
          </Text>
          <SymbolView name="chevron.down" size={10} tintColorClassName="accent-foreground-muted" />
        </Pressable>
        {active && state ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("View workflow run")}
            accessibilityValue={{ text: state.word }}
            className="min-h-11 flex-row items-center gap-1 px-1"
            onPress={() =>
              navigation.navigate("WorkflowRun", { environmentId, runId: active.run.runId })
            }
          >
            <Text
              className={
                state.tone === "input"
                  ? "font-t3-medium text-sm text-warning-foreground"
                  : "font-t3-medium text-sm text-foreground-secondary"
              }
            >
              {state.word}
            </Text>
            <SymbolView
              name="chevron.right"
              size={12}
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        ) : selected && prefs.choice.type === "default" ? (
          <Text className="text-xs text-foreground-muted">{gt("Project default")}</Text>
        ) : null}
      </View>
      {open ? (
        <Sheet title={title} onClose={close} dismissDisabled={saving}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingTop: 8,
              paddingBottom: Math.max(20, insets.bottom),
            }}
          >
            {!enabled ? (
              <Text className="py-2 text-sm text-foreground-secondary">
                {gt("Enable Workflows on this server to run saved graphs.")}
              </Text>
            ) : null}
            {rows.map(({ label, choice }) => {
              const selected =
                choice.type === prefs.choice.type &&
                (choice.type !== "workflow" || choice.id === prefs.effective?.id);
              const disabled = saving || !canChoose || (!enabled && choice.type === "workflow");
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  key={choice.type === "workflow" ? "workflow:" + choice.id : choice.type}
                  onPress={() => void save(choice)}
                  className="min-h-13 flex-row items-center justify-between gap-2 border-b border-border px-1 py-3"
                >
                  <Text
                    className={
                      disabled
                        ? "shrink text-base text-foreground-muted"
                        : "shrink text-base text-foreground"
                    }
                  >
                    {label}
                  </Text>
                  {selected ? (
                    <SymbolView name="checkmark" size={18} tintColorClassName="accent-foreground" />
                  ) : null}
                </Pressable>
              );
            })}
            {error ? (
              <View className="gap-2 pt-3">
                <Text className="text-sm text-danger-foreground">{error}</Text>
                {!items ? (
                  <Button tone="secondary" label={gt("Retry")} onPress={() => void show()} />
                ) : null}
              </View>
            ) : !items ? (
              <Text className="py-3 text-sm text-foreground-muted">{gt("Loading…")}</Text>
            ) : null}
          </ScrollView>
        </Sheet>
      ) : null}
    </View>
  );
}
