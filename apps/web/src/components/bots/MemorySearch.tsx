import type { BotDocument, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId, useState } from "react";
import { useEnvironment } from "~/state/environments";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { useBotWrite } from "./useBots";

export function MemorySearch({
  environmentId,
  profile,
  fallback,
  disabled,
}: {
  environmentId: EnvironmentId;
  profile: BotDocument;
  fallback: boolean;
  disabled: boolean;
}) {
  const gt = useGT();
  const id = useId();
  const host = useEnvironment(environmentId);
  const { save, saving, error } = useBotWrite(environmentId);
  const [repaired, setRepaired] = useState(false);
  if (!host?.serverConfig?.environment.capabilities.botMemorySearch) return null;
  const enabled = profile.localSearch === true;
  const repair = enabled && fallback && !repaired;
  const busy = saving || disabled || !profile.enabled;
  async function change(value: boolean) {
    const result = await save({
      type: "memorySearch",
      id: profile.id,
      revision: profile.revision,
      ...(profile.membership && { leadId: profile.membership.leadId }),
      enabled: value,
    });
    if (result && value) setRepaired(true);
  }
  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={id}>{gt("Local memory search")}</Label>
        <p id={id + "-help"} className="text-xs leading-relaxed text-muted-foreground">
          {gt(
            "Find related English notes on {host}. The first download is 30 MB. Your chat provider receives selected notes.",
            { host: host.label },
          )}
        </p>
        {saving && (!enabled || repair) && (
          <p role="status" className="text-xs">
            {gt("Downloading…")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive-foreground">
            {error}
          </p>
        )}
        {repair && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {gt("The last turn used text search because the local model was unavailable.")}
            <Button variant="link" size="xs" disabled={busy} onClick={() => void change(true)}>
              {gt("Try again")}
            </Button>
          </div>
        )}
      </div>
      <Switch
        id={id}
        aria-describedby={id + "-help"}
        checked={enabled}
        disabled={busy}
        onCheckedChange={(value) => void change(value)}
      />
    </div>
  );
}
