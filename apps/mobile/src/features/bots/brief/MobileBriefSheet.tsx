import { useAtomValue } from "@effect/atom-react";
import { briefSourcesFor } from "@t3tools/client-runtime/bot-jobs";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  acceptsWorkRevision,
  type BotSummary,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type WeekdayPlan,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Modal, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { SheetCloseButton } from "../../../components/ui/SheetHeader";
import { useAppActive } from "../../../lib/appState";
import { useProjects } from "../../../state/entities";
import { useEnvironmentPresentation } from "../../../state/presentation";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { useRetryEnvironment } from "../../connection/useRetryEnvironment";
import { MobileBotAvatar, useMobileBots } from "../../threads/MobileBots";
import { BriefResults } from "./BriefResults";
import {
  currentSources,
  sameSource,
  toggleSource,
  withGrant,
  reviewedSources,
  type ReplyEdit,
} from "./briefSources";
import { useBrief, type BriefRequest, type Selection } from "./useBrief";

type Props = {
  weekday?: WeekdayPlan;
  environmentId: EnvironmentId;
  bot: BotSummary;
  onClose: () => void;
  onOpenThread: (threadId: ThreadId) => void;
};

const empty: Selection = { projectIds: [], sources: [] };

export function MobileBriefSheet(props: Props) {
  return (
    <HomeBrief
      key={JSON.stringify([props.environmentId, props.bot.id, props.weekday?.version])}
      {...props}
    />
  );
}

function HomeBrief({ environmentId, bot, weekday, onClose, onOpenThread }: Props) {
  const gt = useGT();
  const active = useAppActive();
  const retry = useRetryEnvironment();
  const { presentation: host } = useEnvironmentPresentation(environmentId);
  const config = host?.serverConfig;
  const capabilities = config?.environment.capabilities;
  const connected = host?.entry.enabled && host.connection.phase === "connected";
  const allowed = useAtomValue(serverEnvironment.botsBrief.permissionAtom(environmentId));
  const canRead = useAtomValue(serverEnvironment.botsBriefApps.permissionAtom(environmentId));
  const canEdit = useAtomValue(serverEnvironment.botsBriefDraft.permissionAtom(environmentId));
  const canCheck = useAtomValue(serverEnvironment.privateFixAction.permissionAtom(environmentId));
  const directory = useMobileBots(environmentId, !!(active && connected && allowed));
  const current = directory.isSuccess
    ? directory.data?.bots.find((item) => item.id === bot.id)
    : null;
  const ready =
    active &&
    connected &&
    allowed &&
    capabilities?.botBrief &&
    current?.enabled &&
    current.homeThreadId === bot.homeThreadId &&
    current.revision === bot.revision &&
    (!weekday ||
      (capabilities.botWeekdayBrief &&
        weekday.state === "active" &&
        weekday.id === bot.id &&
        acceptsWorkRevision(bot, weekday.revision)));
  const canUseApps = ready && canRead && canEdit && capabilities.briefApps;
  const accounts = useEnvironmentQuery(
    canUseApps ? serverEnvironment.botsBriefAccess({ environmentId, input: {} }) : null,
  );
  const access =
    canUseApps && accounts.isSuccess && !accounts.error && accounts.data
      ? {
          ...accounts.data,
          sources: briefSourcesFor(accounts.data, {
            botId: bot.id,
            scoped: capabilities.botAppAccess === true,
          }).map((source) => (capabilities.botWeekdayBrief ? withGrant(source, bot.id) : source)),
        }
      : null;
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId &&
      !project.archivedAt &&
      !isScratchProject(project, config?.scratchWorkspaceRoot),
  );
  const [override, select] = useState<Selection | null>(null);
  const original = weekday && !override ? reviewedSources(weekday, access?.sources ?? []) : [];
  const selection =
    override ?? (weekday ? { projectIds: weekday.projectIds, sources: original ?? [] } : empty);
  const [edits, setEdits] = useState<readonly ReplyEdit[]>([]);
  const [confirm, setConfirm] = useState(false);
  const close = () => {
    Keyboard.dismiss();
    if (edits.length) setConfirm(!confirm);
    else onClose();
  };
  const missing =
    !original ||
    !currentSources(access, selection.sources) ||
    selection.projectIds.some((id) => !projects.some((project) => project.id === id));
  const warning = !connected
    ? gt("Reconnect to see your brief.")
    : !capabilities?.botBrief
      ? gt("Update this host to use briefs.")
      : !allowed || directory.error
        ? gt("You don’t have access to this brief.")
        : directory.isPending
          ? gt("Checking…")
          : gt("Bot unavailable");

  return (
    <Modal visible presentationStyle="fullScreen" animationType="slide" onRequestClose={close}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <View className="flex-1 bg-screen" accessibilityViewIsModal onAccessibilityEscape={close}>
          <SafeAreaView style={{ flex: 1 }}>
            <View className="flex-row items-center gap-3 px-4 py-3">
              <SheetCloseButton accessibilityLabel={gt("Close brief")} onClose={close} />
              <View className="min-w-0 flex-1">
                <Text accessibilityRole="header" textRole="headline" className="font-t3-medium">
                  {gt("Morning brief")}
                </Text>
                {ready && (
                  <Text numberOfLines={1} className="text-sm text-foreground-muted">
                    {bot.name} · {host.entry.target.label}
                  </Text>
                )}
              </View>
              {ready && <MobileBotAvatar bot={bot} size={34} />}
            </View>
            {confirm && edits.length > 0 && (
              <View className="gap-3 bg-subtle px-5 py-4">
                <Text accessibilityRole="alert">
                  {gt("Discard unsaved replies? Kept replies stay on this host.")}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  <Button label={gt("Cancel")} tone="outline" onPress={() => setConfirm(false)} />
                  <Button label={gt("Discard")} tone="danger" onPress={onClose} />
                </View>
              </View>
            )}
            <ScrollView
              keyboardDismissMode="on-drag"
              automaticallyAdjustKeyboardInsets
              keyboardShouldPersistTaps="handled"
              contentContainerClassName="w-full max-w-2xl self-center gap-4 px-5 pb-10 pt-2"
            >
              {!ready ? (
                <>
                  <Text accessibilityLiveRegion="polite">{warning}</Text>
                  {active && host?.entry.enabled && !connected && (
                    <Button
                      tone="contrast"
                      label={gt("Reconnect")}
                      onPress={() => retry(environmentId)}
                    />
                  )}
                </>
              ) : !original && canUseApps && !accounts.error && !access ? (
                <Text accessibilityLiveRegion="polite">{gt("Checking…")}</Text>
              ) : missing ? (
                <>
                  <Text accessibilityRole="alert">
                    {gt("A selected source is unavailable. Check access or clear the selection.")}
                  </Text>
                  <Button label={gt("Clear selection")} onPress={() => select(empty)} />
                </>
              ) : (
                <Panel
                  key={JSON.stringify([
                    bot.revision,
                    selection.sources.length && access?.version,
                    selection.sources.length && access?.google?.version,
                  ])}
                  {...selection}
                  {...(weekday && { hostZone: weekday.timeZone })}
                  select={select}
                  projects={projects}
                  environmentId={environmentId}
                  bot={bot}
                  onOpenThread={onOpenThread}
                  access={access}
                  canReviewMail={
                    canEdit &&
                    capabilities.botBriefMail === true &&
                    capabilities.briefGoogle === true &&
                    capabilities.botAppAccess === true
                  }
                  checkFixes={!!capabilities.privateFixes && canCheck}
                  sourceError={
                    !!(accounts.error || access?.unavailable || access?.google?.unavailable)
                  }
                  loading={accounts.isPending && !access}
                  edits={edits}
                  onEdit={(item, edit) => {
                    setConfirm(false);
                    setEdits((previous) => {
                      const others = previous.filter(
                        (e) => e.entry !== item.id || !sameSource(e.source, item.source),
                      );
                      return edit ? [...others, edit] : others;
                    });
                  }}
                />
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

function Panel(
  props: BriefRequest & {
    projects: readonly { id: ProjectId; title: string }[];
    select: (next: Selection) => void;
    sourceError: boolean;
    loading: boolean;
  },
) {
  const gt = useGT();
  const brief = useBrief(props);
  const { access, projectIds, sources, select, projects } = props;
  const { busy } = brief;
  const selected = !!(projectIds.length || sources.length);
  const hasResult = !!(brief.projects || brief.context);
  return (
    <>
      {brief.notice ? <Text accessibilityLiveRegion="polite">{brief.notice}</Text> : null}
      {props.edits.length > brief.items.filter((item) => item.edit).length && (
        <Text>
          {gt(
            "Some unsaved replies are hidden. Run the brief with their original sources to see them again.",
          )}
        </Text>
      )}
      {!hasResult && (
        <>
          <Text>
            {gt(
              "Choose what to check once. Only this host reads the selected sources. Nothing goes to a model.",
            )}
          </Text>
          {props.sourceError && (
            <Text accessibilityRole="alert">
              {gt("Could not read a selected source. Check access and try again.")}
            </Text>
          )}
          {props.loading && <Text>{gt("Checking…")}</Text>}
          {!!access?.sources.length && (
            <View className="gap-2">
              <Text className="font-t3-medium">
                {gt("Read only · {zone}", { zone: brief.zone })}
              </Text>
              <View className="overflow-hidden rounded-2xl">
                {access.sources.map((source) => {
                  const kind = source.kind === "mail" ? gt("Mail") : gt("Calendar");
                  return (
                    <SelectionRow
                      key={source.key}
                      role="checkbox"
                      title={source.label}
                      subtitle={[kind, source.account, source.sample && gt("Test data")]
                        .filter(Boolean)
                        .join(" · ")}
                      disabled={busy || !currentSources(access, [source])}
                      selected={sources.some((item) => sameSource(item, source))}
                      onPress={() => select({ projectIds, sources: toggleSource(sources, source) })}
                    />
                  );
                })}
              </View>
            </View>
          )}
          {!!projects.length && (
            <View className="gap-2">
              <Text className="font-t3-medium">{gt("Projects")}</Text>
              <View className="overflow-hidden rounded-2xl">
                {projects.map(({ id, title }) => {
                  const checked = projectIds.includes(id);
                  return (
                    <SelectionRow
                      key={id}
                      role="checkbox"
                      title={title}
                      selected={checked}
                      disabled={busy || (!checked && projectIds.length >= 12)}
                      onPress={() =>
                        select({
                          sources,
                          projectIds: checked
                            ? projectIds.filter((p) => p !== id)
                            : [...projectIds, id],
                        })
                      }
                    />
                  );
                })}
              </View>
            </View>
          )}
          {!selected && !props.loading && (!!access?.sources.length || !!projects.length) && (
            <Text className="text-sm text-foreground-muted">
              {gt("Select a source or project to run the brief.")}
            </Text>
          )}
          {!props.loading && !access?.sources.length && !projects.length && (
            <Text>{gt("Add a project or connect a source on this host to run a brief.")}</Text>
          )}
        </>
      )}
      <View className="flex-row flex-wrap gap-2">
        <Button
          tone="contrast"
          label={hasResult ? gt("Refresh") : gt("Run once")}
          disabled={!selected}
          loading={busy}
          onPress={() => void brief.run()}
        />
        {selected && (
          <Button
            tone="outline"
            label={hasResult ? gt("Change sources") : gt("Clear selection")}
            disabled={busy}
            onPress={() => {
              brief.reset();
              if (!hasResult) select(empty);
            }}
          />
        )}
      </View>
      {hasResult && <BriefResults brief={brief} projects={projects} onEdit={props.onEdit} />}
    </>
  );
}
