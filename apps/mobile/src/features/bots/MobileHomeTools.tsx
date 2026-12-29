import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { BotSummary, BotSelection, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useOpenLinkedThread } from "../threads/useOpenLinkedThread";
import { MobileBriefSheet } from "./brief/MobileBriefSheet";
import { useMobileBotAccess } from "./useMobileBotAccess";

export function MobileHomeTools({
  environmentId,
  selection,
  threadId,
}: {
  environmentId: EnvironmentId;
  selection: BotSelection;
  threadId: ThreadId | null;
}) {
  const gt = useGT();
  const openThread = useOpenLinkedThread();
  const { bot } = useMobileBotAccess(environmentId, selection, threadId);
  const allowed = useAtomValue(serverEnvironment.botsBrief.permissionAtom(environmentId));
  const supported = useEnvironmentServerConfig(environmentId)?.environment.capabilities.botBrief;
  // Keep the editor mounted across lost access. The sheet gates every read and hides drafts until rechecked.
  const [review, setReview] = useState<BotSummary | null>(null);
  return (
    <>
      {bot && allowed && supported ? (
        <View className="flex-row flex-wrap items-center gap-x-3">
          <Pressable
            accessibilityRole="button"
            className="min-h-[44px] flex-row items-center gap-1.5 px-1 active:opacity-70 android:min-h-[48px]"
            onPress={() => {
              Keyboard.dismiss();
              setReview(bot);
            }}
          >
            <SymbolView
              name="calendar.badge.clock"
              size={15}
              tintColorClassName="accent-foreground"
            />
            <Text className="text-sm font-t3-medium text-foreground">{gt("Brief me")}</Text>
          </Pressable>
        </View>
      ) : null}
      {review ? (
        <MobileBriefSheet
          environmentId={environmentId}
          bot={review}
          onClose={() => setReview(null)}
          onOpenThread={(id) => {
            setReview(null);
            openThread(scopeThreadRef(environmentId, id));
          }}
        />
      ) : null}
    </>
  );
}
