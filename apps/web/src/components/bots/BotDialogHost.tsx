import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense } from "react";
import { botPanelAtom, openBotPanel } from "./botPanel";

const AgentChatDialog = lazy(() => import("./AgentChatDialog"));
const WeekdayDialog = lazy(() => import("./WeekdayDialog"));
const BotDialog = lazy(() => import("./BotDialog"));

export function BotDialogHost() {
  const target = useAtomValue(botPanelAtom);
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      {target.weekday ? (
        <WeekdayDialog
          key={JSON.stringify(target)}
          environmentId={target.environmentId}
          initialBotId={target.botId}
          close={() => openBotPanel(null)}
        />
      ) : target.newChatFor ? (
        <AgentChatDialog
          key={JSON.stringify(target)}
          agentId={target.newChatFor}
          environmentId={target.environmentId}
          close={() => openBotPanel(null)}
        />
      ) : (
        <BotDialog key={JSON.stringify(target)} target={target} close={() => openBotPanel(null)} />
      )}
    </Suspense>
  );
}
