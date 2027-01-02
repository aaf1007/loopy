import { useState, type FormEvent } from "react";
import { engineNames } from "../engine.ts";
import { Avatar } from "./Avatar.tsx";
import { useChatModel } from "./ChatModel.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import "./bots.css";
import type { Avatar as AvatarFace, Bot, Snapshot } from "../domain.ts";

const faces: AvatarFace[] = ["Sunny", "Bolt", "Scout", "Clover", "Pip", "Echo", "Comet", "Nova"];

type Props = {
  bot?: Bot;
  state: Snapshot;
  canDelete: boolean;
  onSave: (bot: Bot) => Promise<void>;
  onDelete: () => void;
};

export function BotEditor({ bot, state, canDelete, onSave, onDelete }: Props) {
  const [name, setName] = useState(bot?.name ?? "");
  const [face, setFace] = useState<AvatarFace>(bot?.avatar ?? "Sunny");
  const [instructions, setInstructions] = useState(bot?.instructions ?? "");
  const [notes, setNotes] = useState(bot?.notes ?? "");
  const { fields, settings, ready } = useChatModel(bot);
  const canSave = ready || settings.subscription === bot?.subscription;
  const [codingModel, setCodingModel] = useState(bot?.codingModel);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canSave) return;
    setSaving(true);
    setError("");
    try {
      await onSave({
        id: bot?.id ?? crypto.randomUUID(),
        name: name.trim(),
        avatar: face,
        instructions,
        notes,
        ...settings,
        codingModel,
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t save this bot.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack bot-editor" onSubmit={save}>
      <label className="stack bot-field">
        <span>Name</span>
        <input
          className="bot-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={42}
          required
          data-focus
        />
      </label>

      <fieldset className="stack bot-field bot-face-field">
        <legend>Face</legend>
        <div className="bot-faces" role="group" aria-label="Choose a face">
          {faces.map((option) => (
            <button
              key={option}
              type="button"
              className={`bot-face${face === option ? " selected" : ""}`}
              aria-label={option}
              aria-pressed={face === option}
              onClick={() => setFace(option)}
            >
              <Avatar face={option} size={30} />
            </button>
          ))}
        </div>
      </fieldset>

      <label className="stack bot-field">
        <span>Role and instructions</span>
        <textarea
          className="bot-input bot-textarea"
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
          maxLength={3000}
          rows={3}
          placeholder="How should this bot help?"
        />
      </label>
      <label className="stack bot-field">
        <span>
          {settings.subscription?.shareNotes
            ? "Notes shared with " + engineNames[settings.subscription.engine]
            : "Private notes"}
        </span>
        <textarea
          className="bot-input bot-textarea"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={6000}
          rows={2}
          placeholder="Preferences and details for this bot"
        />
      </label>

      <div className="stack bot-field">
        <span>Chat model</span>
        {fields}
      </div>

      {state.host.state === "connected" && state.host.canWrite && (
        <ModelPicker
          label="Default T3 coding model"
          providers={state.providers}
          selected={codingModel}
          change={(choice) =>
            setCodingModel(choice && { ...choice, environmentId: state.host.environmentId! })
          }
        />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="actions bot-editor-actions">
        {canDelete && (
          <button className="danger" type="button" onClick={onDelete}>
            Delete bot
          </button>
        )}
        <button className="primary" type="submit" disabled={saving || !canSave || !name.trim()}>
          {saving ? "Saving…" : "Save bot"}
        </button>
      </div>
    </form>
  );
}
