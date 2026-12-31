import {
  botCharacter,
  characterAvatar,
  type Appearance,
} from "@t3tools/client-runtime/bot-mascots";
import {
  BOT_FACES,
  type BotKind,
  type BotProfile,
  type BotSummary,
  type Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { DialogTitle } from "../ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectItem, SelectPopup } from "../ui/select";
import { BotAvatar } from "./BotAvatar";
import { BotModelPicker } from "./BotProfileFields";
import type { BotPanel } from "./botPanel";

type Starter = { name: string; role: string; kind: BotKind; soul: string; appearance: Appearance };

export function MemberForm({
  target,
  lead,
  members,
  profile,
  templates,
  kind,
  role,
  choose,
  change,
  stale,
  reload,
  error,
  busy,
  close,
  save,
}: {
  target: BotPanel;
  lead: BotSummary;
  members: readonly Teammate[];
  profile: BotProfile;
  templates: readonly Starter[];
  kind: BotKind;
  role: string;
  choose: (kind: BotKind, role: string) => void;
  change: (patch: Partial<BotProfile>) => void;
  stale: boolean;
  reload: () => void;
  error: string;
  busy: boolean;
  close: () => void;
  save: () => void;
}) {
  const gt = useGT();
  const [tried, validate] = useState(false);
  const editing = !!target.botId;
  const coding = kind === "coding";
  const roles = coding
    ? [role === gt("Builds") ? role : gt("Implementation"), gt("Testing"), gt("Code review")]
    : [gt("Writing"), gt("Research"), gt("Planning")];
  const taken = new Set(
    [
      lead.name,
      ...members
        .filter((m) => m.enabled && m.id !== target.botId && m.membership.leadId === lead.id)
        .map((m) => m.name),
    ].map((name) => name.toLowerCase()),
  );
  const duplicate = taken.has(profile.name.trim().toLowerCase());
  const available = templates.filter(({ name }) => !taken.has(name.toLowerCase()));
  const appearance = botCharacter(profile);
  const custom = !roles.includes(role);
  const incomplete = !profile.name.trim() || !profile.soul.trim() || !role.trim();
  function nextFace() {
    const index = appearance ? BOT_FACES.indexOf(appearance.face) + 1 : 0;
    change(
      characterAvatar({
        face: BOT_FACES[index % BOT_FACES.length]!,
        color: appearance?.color ?? "#726ef1",
      }),
    );
  }
  return (
    <>
      <DialogTitle>
        {editing ? gt("Edit teammate") : gt("Add to {name}’s team", { name: lead.name })}
      </DialogTitle>
      <form
        className="messenger-dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          validate(true);
          if (!incomplete && !duplicate && !busy && !stale) save();
        }}
      >
        <fieldset disabled={busy} className="messenger-creation min-w-0">
          <p className="messenger-note">
            {gt("Only for {name}. Starts with its own memory, chats and app permissions.", {
              name: lead.name,
            })}
          </p>
          {available.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {available.map(({ name, appearance, kind, role, soul }) => (
                <button
                  key={name}
                  type="button"
                  className="flex cursor-pointer items-center gap-1.5 rounded-full bg-(--chat-tile) px-3 py-1.5 text-caption hover:bg-(--chat-press)"
                  aria-label={name + " · " + role}
                  onClick={() => {
                    choose(kind, role);
                    change({ name, ...appearance, soul });
                  }}
                >
                  <BotAvatar avatar={appearance} size={16} />
                  {name}
                </button>
              ))}
            </div>
          )}
          {!editing && (
            <div role="group" aria-label={gt("New bot or agent")} className="messenger-segments">
              <button
                type="button"
                aria-pressed={!coding}
                onClick={() => coding && choose("bot", gt("Writing"))}
              >
                {gt("Bot")}
              </button>
              <button
                type="button"
                aria-pressed={coding}
                onClick={() => !coding && choose("coding", gt("Code review"))}
              >
                {gt("Coding agent")}
              </button>
            </div>
          )}
          <div className="flex items-end gap-2.25">
            <button
              type="button"
              className="grid size-12.5 shrink-0 cursor-pointer place-items-center rounded-2xl bg-(--chat-tile) hover:bg-(--chat-press)"
              aria-label={gt("Next character")}
              onClick={nextFace}
            >
              <BotAvatar avatar={profile} size={37} />
            </button>
            <label className="messenger-field min-w-0 flex-1">
              {gt("Name")}
              <input
                required
                data-slot="dialog-action"
                autoComplete="off"
                maxLength={64}
                placeholder={coding ? gt("e.g. Scout") : gt("e.g. Echo")}
                value={profile.name}
                onChange={(event) => change({ name: event.target.value })}
              />
            </label>
          </div>
          <div className="messenger-field">
            {gt("Role")}
            <Select value={custom ? "" : role} onValueChange={(value) => choose(kind, value ?? "")}>
              <SelectTrigger
                aria-label={gt("Role")}
                size="messenger"
                variant="messenger"
                className="min-w-0 w-full"
              >
                <SelectValue>{custom ? gt("Custom") : role}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {roles.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
                <SelectItem value="">{gt("Custom")}</SelectItem>
              </SelectPopup>
            </Select>
            {custom && (
              <input
                required
                aria-label={gt("Custom")}
                maxLength={64}
                value={role}
                onChange={(event) => choose(kind, event.target.value)}
              />
            )}
          </div>
          <label className="messenger-field">
            {gt("Instructions")}
            <textarea
              required
              rows={2}
              maxLength={16000}
              placeholder={gt("What should this teammate do?")}
              value={profile.soul}
              onChange={(event) => change({ soul: event.target.value })}
            />
          </label>
          <BotModelPicker
            messenger
            environmentId={target.environmentId}
            projectId={target.projectId ?? null}
            selection={profile.modelSelection}
            tools={false}
            choose={(modelSelection) => change({ modelSelection })}
          />
          {stale && (
            <p role="alert" className="messenger-note">
              {gt("Someone changed this profile. Reload to use the latest version.")}{" "}
              <button type="button" className="cursor-pointer underline" onClick={reload}>
                {gt("Reload")}
              </button>
            </p>
          )}
          {tried && incomplete && (
            <p role="alert" className="text-caption text-(--chat-red)">
              {gt("Enter a name, role and instructions.")}
            </p>
          )}
          {tried && duplicate && (
            <p role="alert" className="text-caption text-(--chat-red)">
              {gt("That name is taken on this team.")}
            </p>
          )}
          {error && (
            <p className="messenger-note" role="alert">
              {error}
            </p>
          )}
        </fieldset>
        <div className="messenger-actions">
          <button type="button" disabled={busy} onClick={close}>
            {gt("Cancel")}
          </button>
          <button type="submit" className="messenger-solid" disabled={busy || stale}>
            {editing ? gt("Save changes") : gt("Add teammate")}
          </button>
        </div>
      </form>
    </>
  );
}
