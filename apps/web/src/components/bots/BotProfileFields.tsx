import { useAtomValue } from "@effect/atom-react";
import {
  BOT_OTTERS,
  supportsBotConnectors,
  type BotProfile,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { UploadIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "~/providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Textarea } from "../ui/textarea";
import { BotAvatar } from "./BotAvatar";

async function readAvatar(file: File): Promise<string | null> {
  if (!["image/webp", "image/jpeg", "image/png"].includes(file.type) || file.size > 5 * 1024 * 1024)
    return null;
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const edge = Math.min(image.width, image.height);
    const drawing = canvas.getContext("2d");
    if (!drawing || !edge) return null;
    drawing.drawImage(
      image,
      (image.width - edge) / 2,
      (image.height - edge) / 2,
      edge,
      edge,
      0,
      0,
      128,
      128,
    );
    const data = canvas.toDataURL("image/webp", 0.82);
    return data.length <= 32_768 ? data : null;
  } finally {
    image.close();
  }
}

export function BotModelPicker({
  environmentId,
  projectId,
  selection,
  tools,
  repairModels,
  choose,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  selection: ModelSelection | null;
  tools: boolean;
  repairModels?: readonly ProviderInstanceEntry[];
  choose: (value: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const label = repairModels ? gt("Worker model") : gt("Model for new chats");
  const entries = repairModels ?? providerInstanceEntriesFor(providers, settings, projectId);
  const selected = entries.find((entry) => entry.instanceId === selection?.instanceId);
  const active = selected ?? entries[0];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label>{label}</Label>
      {active ? (
        <ProviderModelPicker
          environmentId={environmentId}
          activeInstanceId={active.instanceId}
          model={selection?.model ?? ""}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={getCustomModelOptionsByInstance(
            settings,
            providers,
            active.instanceId,
            selection?.model ?? "",
          )}
          isComposerOwned={false}
          triggerAriaLabel={label}
          {...(!selection && {
            triggerLabel: repairModels ? gt("Choose a model") : gt("Chat default"),
          })}
          onInstanceModelChange={(instanceId, model) =>
            choose(pickModelSelection(selection, instanceId, model))
          }
        />
      ) : (
        <span className="text-sm text-muted-foreground">
          {repairModels ? gt("No available models") : gt("Chat default")}
        </span>
      )}
      {selection && selected && (
        <TraitsPicker
          provider={selected.driverKind}
          models={selected.models}
          model={selection.model}
          modelOptions={selection.options ?? []}
          allowPromptInjectedEffort={false}
          onModelOptionsChange={(options) =>
            choose(createModelSelection(selection.instanceId, selection.model, options))
          }
        />
      )}
      {selection && !repairModels && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Use chat default")}
          onClick={() => choose(null)}
        >
          <XIcon />
        </Button>
      )}
      {selection && tools && !supportsBotConnectors(selected?.driverKind) && (
        <p role="status" className="w-full text-xs text-warning-foreground">
          {gt("Choose Codex or Claude Code to use this bot’s tools.")}
        </p>
      )}
    </div>
  );
}

export function BotProfileFields({
  environmentId,
  projectId,
  profile,
  change,
  manualOnly,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  profile: BotProfile;
  manualOnly?: boolean;
  change: (patch: Partial<BotProfile>) => void;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState(false);
  async function upload(file: File) {
    const avatar = await readAvatar(file).catch(() => null);
    setUploadError(!avatar);
    if (avatar) change({ avatar });
  }
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="bot-name">{gt("Name")}</Label>
        <Input
          id="bot-name"
          autoComplete="off"
          maxLength={64}
          value={profile.name}
          onChange={(event) => change({ name: event.target.value })}
          placeholder={gt("Jira Scout")}
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{gt("Avatar")}</legend>
        <div className="flex flex-wrap items-center gap-2">
          {BOT_OTTERS.map((avatar) => (
            <Tooltip key={avatar}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={avatar}
                    aria-pressed={profile.avatar === avatar}
                    className={cn(
                      "inline-flex cursor-pointer rounded-full p-0.5 ring-inset outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      profile.avatar === avatar && "ring-2 ring-primary",
                    )}
                    onClick={() => {
                      change({ avatar });
                      setUploadError(false);
                    }}
                  />
                }
              >
                <BotAvatar avatar={avatar} size={38} />
              </TooltipTrigger>
              <TooltipPopup>{avatar}</TooltipPopup>
            </Tooltip>
          ))}
          <input
            ref={input}
            type="file"
            className="hidden"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
              event.target.value = "";
            }}
          />
          <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
            <UploadIcon />
            {gt("Upload")}
          </Button>
        </div>
        {uploadError && (
          <p role="alert" className="text-xs text-destructive-foreground">
            {gt("Choose a PNG, JPEG or WebP up to 5 MB.")}
          </p>
        )}
      </fieldset>
      <BotModelPicker
        environmentId={environmentId}
        projectId={projectId}
        selection={profile.modelSelection}
        tools={profile.grants.length > 0}
        choose={(modelSelection) => change({ modelSelection })}
      />
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="bot-soul">{gt("Soul")}</Label>
          <span className="text-xs text-muted-foreground">{gt("Markdown")}</span>
        </div>
        <Textarea
          id="bot-soul"
          rows={5}
          maxLength={16_000}
          value={profile.soul}
          onChange={(event) => change({ soul: event.target.value })}
          placeholder={gt(
            "Prepare my stand-up in three bullets. Link each Jira ticket and flag blockers.",
          )}
        />
        <p className="text-xs text-muted-foreground">
          {gt(
            "These instructions apply to every chat with this bot. Keep passwords and tokens out of the Soul.",
          )}
        </p>
      </div>
      {!manualOnly && (
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="bot-memory-mode">{gt("Suggest memories")}</Label>
            <p className="mt-1 text-xs text-muted-foreground">
              {gt("You review each suggestion before it’s saved. Turn off for manual notes only.")}
            </p>
          </div>
          <Switch
            id="bot-memory-mode"
            checked={profile.memoryMode === "ask"}
            onCheckedChange={(enabled) => change({ memoryMode: enabled ? "ask" : "manual" })}
          />
        </div>
      )}
    </>
  );
}
