import { useAtomValue } from "@effect/atom-react";
import {
  formatHostTime,
  sameWeekdaySource,
  weekdayChoices,
  weekdaySelection,
  weekdayTime,
} from "@t3tools/client-runtime/bot-jobs";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  weekdayHours,
  type BotSummary,
  type EnvironmentId,
  type WeekdayChange,
  type WeekdaySnapshot,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { SheetCloseButton } from "../../../components/ui/SheetHeader";
import { useEnvironmentServerConfig, useProjects } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { Actions } from "../proof/CardParts";
import { useHostAction } from "../proof/useHostAction";

type Props = {
  environmentId: EnvironmentId;
  host: string;
  snapshot: WeekdaySnapshot & { bot: BotSummary };
  onRefresh: () => void;
};

export function MobileRoutine(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const state = props.snapshot.brief?.plan.state;
  const status =
    state === "blocked" ? gt("Review required") : state === "paused" ? gt("Paused") : null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        className="min-h-[44px] shrink flex-row items-center px-2 active:opacity-70 android:min-h-[48px]"
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
      >
        <Text
          className={
            state === "blocked"
              ? "font-t3-medium text-sm text-warning-foreground"
              : "font-t3-medium text-sm text-foreground"
          }
        >
          {[gt("Routine"), status].filter(Boolean).join(" · ")}
        </Text>
      </Pressable>
      {open && (
        <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={close}>
          <SafeAreaProvider style={{ flex: 1 }}>
            <View
              className="flex-1 bg-sheet-solid"
              accessibilityViewIsModal
              onAccessibilityEscape={close}
            >
              <SafeAreaView style={{ flex: 1 }}>
                <View className="flex-row items-center gap-3 px-4 py-3">
                  <SheetCloseButton accessibilityLabel={gt("Close")} onClose={close} />
                  <View className="min-w-0 flex-1">
                    <Text accessibilityRole="header" textRole="headline" className="font-t3-medium">
                      {gt("Morning brief")}
                    </Text>
                    <Text className="text-sm text-foreground-muted">
                      {props.snapshot.bot.name} · {props.host}
                    </Text>
                  </View>
                </View>
                <ScrollView contentContainerClassName="w-full max-w-2xl self-center gap-4 px-5 pb-10">
                  <Editor {...props} close={close} />
                </ScrollView>
              </SafeAreaView>
            </View>
          </SafeAreaProvider>
        </Modal>
      )}
    </>
  );
}

function Editor({ environmentId, snapshot, close, onRefresh }: Props & { close: () => void }) {
  const gt = useGT();
  const { bot } = snapshot;
  const config = useEnvironmentServerConfig(environmentId);
  const caps = config?.environment.capabilities;
  const read = useAtomValue(serverEnvironment.botsBrief.permissionAtom(environmentId));
  const apps = useAtomValue(serverEnvironment.botsBriefApps.permissionAtom(environmentId));
  const allowed = read && apps && caps?.botBrief && caps.briefApps && caps.botAppAccess;
  const access = useEnvironmentQuery(
    allowed ? serverEnvironment.botsBriefAccess({ environmentId, input: {} }) : null,
  );
  const options = weekdayChoices(
    allowed && access.isSuccess && !access.error ? access.data : null,
    bot.id,
  );
  const projects = useProjects().filter(
    (p) =>
      p.environmentId === environmentId &&
      !p.archivedAt &&
      !isScratchProject(p, config?.scratchWorkspaceRoot),
  );
  const { pending, run } = useHostAction(
    environmentId,
    serverEnvironment.botsWeekdayChange,
    onRefresh,
  );
  const [initial] = useState({
    plan: snapshot.brief?.plan,
    zone: snapshot.timeZone,
    revision: bot.revision,
  });
  const { plan, zone, revision } = initial;
  const [failed, setFailed] = useState(false);
  const [hour, setHour] = useState(plan?.hour ?? 8);
  const [projectIds, setProjects] = useState(plan?.projectIds ?? []);
  const [sources, setSources] = useState(plan?.sources ?? []);
  const { missing, unchanged, canSave } = weekdaySelection({
    plan,
    hour,
    sources,
    projectIds,
    projects,
    options,
  });
  const changed =
    zone !== snapshot.timeZone ||
    plan?.version !== snapshot.brief?.plan.version ||
    revision !== bot.revision;
  const disabled = pending || changed;
  const save = async (input: WeekdayChange) => {
    if (disabled) return;
    setFailed(false);
    const result = await run(input);
    if (result?._tag === "Success") close();
    if (result?._tag === "Failure") setFailed(true);
  };
  const loading = allowed && access.isPending && !access.data && !access.error;
  const appError = allowed && (access.error || access.data?.google?.unavailable);
  const active = plan?.state === "active";
  return (
    <>
      <View className="gap-1">
        <Text className="font-t3-medium">{gt("Weekday mornings")}</Text>
        <Text className="text-sm text-foreground-muted">
          {gt("Read only · No model calls · {zone}", { zone })}
        </Text>
        {plan && active && !changed && (
          <Text className="text-sm text-foreground-muted">
            {gt("Next run")} ·{" "}
            {formatHostTime(plan, plan.nextAt, {
              weekday: "short",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </Text>
        )}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {weekdayHours.map((h) => (
          <Pressable
            key={h}
            accessibilityRole="radio"
            accessibilityState={{ checked: hour === h, disabled }}
            className={
              h === hour
                ? "min-h-12 grow items-center justify-center rounded-full bg-foreground px-3"
                : "min-h-12 grow items-center justify-center rounded-full bg-grouped-card px-3 active:opacity-70"
            }
            disabled={disabled}
            onPress={() => setHour(h)}
          >
            <Text
              className={
                h === hour ? "font-t3-medium text-sm text-screen" : "text-sm text-foreground"
              }
            >
              {weekdayTime(h)}
            </Text>
          </Pressable>
        ))}
      </View>
      {loading && <Text>{gt("Checking…")}</Text>}
      {!!appError && (
        <Text accessibilityRole="alert">
          {gt("Could not read a selected source. Check access and try again.")}
        </Text>
      )}
      {!!options.length && (
        <View className="overflow-hidden rounded-2xl">
          {options.map(({ ref, account }) => {
            const selected = sources.some((s) => sameWeekdaySource(s, ref));
            return (
              <SelectionRow
                key={ref.key}
                role="checkbox"
                title={ref.kind === "mail" ? gt("Mail") : gt("Calendar")}
                subtitle={account}
                selected={selected}
                disabled={disabled}
                onPress={() => {
                  const rest = sources.filter((s) => s.kind !== ref.kind);
                  setSources(selected ? rest : [...rest, ref]);
                }}
              />
            );
          })}
        </View>
      )}
      {!!projects.length && (
        <View className="gap-2">
          <Text className="font-t3-medium">{gt("Project activity")}</Text>
          <View className="overflow-hidden rounded-2xl">
            {projects.map((p) => {
              const selected = projectIds.includes(p.id);
              return (
                <SelectionRow
                  key={p.id}
                  role="checkbox"
                  title={p.title}
                  subtitle={p.workspaceRoot}
                  selected={selected}
                  disabled={disabled || (!selected && projectIds.length >= 12)}
                  onPress={() =>
                    setProjects(
                      selected ? projectIds.filter((id) => id !== p.id) : [...projectIds, p.id],
                    )
                  }
                />
              );
            })}
          </View>
        </View>
      )}
      {failed || changed ? (
        <Text accessibilityRole="alert">
          {gt("This request changed or is no longer available. Review the current result.")}
        </Text>
      ) : missing && !loading ? (
        <View className="gap-2">
          <Text accessibilityRole="alert">
            {gt("A selected source is unavailable. Check access or clear the selection.")}
          </Text>
          <Button
            label={gt("Clear selection")}
            disabled={pending}
            onPress={() => {
              setSources([]);
              setProjects([]);
            }}
          />
        </View>
      ) : !loading && !options.length && !projects.length ? (
        <Text>{gt("Add a project or connect a source on this host to run a brief.")}</Text>
      ) : !canSave && !loading ? (
        <Text className="text-sm text-foreground-muted">
          {gt("Select a source or project to run the brief.")}
        </Text>
      ) : null}
      <Actions>
        {!unchanged && (
          <Button
            tone="primary"
            label={active ? gt("Save") : plan?.state === "paused" ? gt("Resume") : gt("Enable")}
            disabled={disabled || !canSave}
            onPress={() =>
              void save({
                action: "save",
                id: bot.id,
                revision,
                version: plan?.version ?? null,
                timeZone: zone,
                hour,
                sources,
                projectIds,
              })
            }
          />
        )}
        {active && (
          <Button
            label={gt("Pause")}
            disabled={disabled}
            onPress={() => void save({ action: "pause", id: bot.id, version: plan.version })}
          />
        )}
        {plan && (
          <Button
            label={gt("Remove")}
            tone="outline"
            disabled={disabled}
            onPress={() =>
              Dialog.confirm({
                title: gt("Remove this morning brief and its latest update?"),
                destructive: true,
                confirmText: gt("Remove"),
                onConfirm: () => void save({ action: "remove", id: bot.id, version: plan.version }),
              })
            }
          />
        )}
      </Actions>
    </>
  );
}
