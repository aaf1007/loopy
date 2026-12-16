import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense } from "react";
import { botPanelAtom, openBotPanel } from "./botPanel";

const BotDialog = lazy(() => import("./BotDialog"));

export function BotDialogHost() {
  const target = useAtomValue(botPanelAtom);
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <BotDialog key={JSON.stringify(target)} target={target} close={() => openBotPanel(null)} />
    </Suspense>
  );
}
