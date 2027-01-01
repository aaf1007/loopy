import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { BotHandoff, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useProject } from "../../state/entities";

export function BotSessionNotice(props: {
  environmentId: EnvironmentId;
  brief: BotHandoff;
  expanded: boolean;
  onToggle: () => void;
}) {
  const gt = useGT();
  const label =
    props.brief.method === "automatic"
      ? gt("Fresh session · Automatic")
      : gt("Fresh session · Manual");
  return (
    <View className="mb-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: props.expanded }}
        accessibilityLabel={label}
        onPress={props.onToggle}
        className="min-h-14 flex-row items-center gap-2 rounded-xl active:bg-subtle"
      >
        <View className="h-px flex-1 bg-border" />
        <SymbolView name="arrow.clockwise" size={13} tintColorClassName="accent-icon-muted" />
        <Text className="shrink text-center text-xs text-foreground-muted">{label}</Text>
        <SymbolView
          name={props.expanded ? "chevron.up" : "chevron.down"}
          size={11}
          tintColorClassName="accent-icon-muted"
        />
        <View className="h-px flex-1 bg-border" />
      </Pressable>
      {props.expanded && <SessionDetails environmentId={props.environmentId} brief={props.brief} />}
    </View>
  );
}

function Detail({ label, text }: { label: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <View className="gap-0.5">
      <Text className="font-t3-medium text-xs text-foreground-muted">{label}</Text>
      <Text selectable className="text-sm text-foreground">
        {text}
      </Text>
    </View>
  );
}

export function SessionDetails({
  environmentId,
  brief,
}: {
  environmentId: EnvironmentId;
  brief: BotHandoff;
}) {
  const gt = useGT();
  const project = useProject(scopeProjectRef(environmentId, brief.projectId));
  const scope = [project?.title, brief.branch].filter(Boolean).join(" · ");
  const next = {
    check: gt("Check the assignments together before reporting back."),
    review: gt("Leave the changes ready for review."),
    paused: gt("Wait for the stopped work to be resumed."),
    wait: gt("Wait for the next request."),
  };
  return (
    <View className="mb-2 gap-3 rounded-2xl border border-border bg-card p-4">
      {!!scope && <Text className="text-xs text-foreground-muted">{scope}</Text>}
      <Text selectable className="font-t3-medium text-sm text-foreground">
        {brief.goal}
      </Text>
      <Detail label={gt("Request")} text={brief.request} />
      <Detail label={gt("Shared")} text={brief.shared} />
      {brief.jobs.map((job) => (
        <Detail
          key={job.id}
          label={job.name ?? gt("Subagent")}
          text={
            job.state === "finished"
              ? gt("Finished · {task}", { task: job.title })
              : job.state === "stopped"
                ? gt("Paused · {task}", { task: job.title })
                : gt("Was working on “{task}”", { task: job.title })
          }
        />
      ))}
      <Detail label={gt("Files")} text={brief.files.join(" · ")} />
      <Detail label={gt("Result")} text={brief.result} />
      {brief.testReport && (
        <Detail
          label={gt("Tests")}
          text={[
            brief.testReport.runner,
            gt("{count} passed", { count: brief.testReport.tests }),
          ].join(" · ")}
        />
      )}
      <Detail label={gt("Next")} text={next[brief.next]} />
      <View className="flex-row items-center gap-2 border-t border-border pt-3">
        <SymbolView
          name={{ ios: "lock", android: "lock" }}
          size={14}
          tintColorClassName="accent-icon-muted"
        />
        <Text className="flex-1 text-xs text-foreground-muted">
          {gt("Drafts and unshared side messages stayed private.")}
        </Text>
      </View>
    </View>
  );
}
