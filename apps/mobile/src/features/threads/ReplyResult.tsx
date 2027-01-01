import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { checkpointResults } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { OrchestrationV2ConversationMessage, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { environmentThreadDetails } from "../../state/threads";
import { getReviewSectionIdForCheckpoint } from "../review/reviewModel";
import { setReviewSelectedSectionId } from "../review/reviewState";

const resultsForThread = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get) => {
    const summaries = get(environmentThreadDetails.checkpointSummariesAtom(ref));
    if (!summaries.length) return;
    const detail = get(environmentThreadDetails.quietThreadAtom(ref));
    if (!detail) return;
    return checkpointResults({
      threadId: ref.threadId,
      runs: detail.projection.runs,
      items: detail.projection.visibleTurnItems,
      summaries,
    });
  }).pipe(Atom.setIdleTTL(0));
});

export function ReplyResult({
  thread,
  message,
}: {
  thread: ScopedThreadRef;
  message: Pick<OrchestrationV2ConversationMessage, "id" | "runId" | "streaming">;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const result = useAtomValue(resultsForThread(threadKey(thread)))?.(message);
  if (!result) return null;
  const { totals, checks } = result;
  const files = gt("{count, plural, one {{count} file} other {{count} files}}", {
    count: totals.count,
  });
  const outcome = () => {
    if (!checks) return null;
    const { count, status } = checks;
    switch (status) {
      case "passed":
        return gt("{count} passed", { count });
      case "failed":
        return gt("{count, plural, one {{count} check failed} other {{count} checks failed}}", {
          count,
        });
      case "successful":
        return gt("Exit {code}", { code: 0 });
      case "unverified":
        return gt("Tests unverified");
    }
  };
  const label = outcome();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        gt("Review changes"),
        files,
        `+${totals.additions} −${totals.deletions}`,
        label,
      ]
        .filter(Boolean)
        .join(" · ")}
      onPress={() => {
        setReviewSelectedSectionId(
          scopedThreadKey(thread.environmentId, thread.threadId),
          getReviewSectionIdForCheckpoint(result),
        );
        navigation.navigate("ThreadReview", thread);
      }}
      className="mt-1 min-h-[48px] flex-row flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl bg-subtle px-3 py-2 active:opacity-70"
    >
      <SymbolView
        name="doc.text"
        size={15}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
      <Text className="text-xs text-foreground">{files}</Text>
      <View className="flex-row gap-1">
        <Text className="font-t3-medium text-xs text-adaptive-emerald-700-300">
          +{totals.additions}
        </Text>
        <Text className="font-t3-medium text-xs text-adaptive-rose-700-300">
          −{totals.deletions}
        </Text>
      </View>
      <View className="grow" />
      {label && (
        <Text
          className={
            checks?.status === "passed"
              ? "text-xs text-adaptive-emerald-700-300"
              : checks?.status === "failed"
                ? "text-xs text-adaptive-rose-700-300"
                : "text-xs text-foreground-muted"
          }
        >
          {label}
        </Text>
      )}
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}
