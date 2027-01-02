import { useState, type FormEvent } from "react";
import { Avatar } from "./Avatar.tsx";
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
  loadModels: () => Promise<string[]>;
};

export function BotEditor({ bot, state, canDelete, onSave, onDelete, loadModels }: Props) {
  const [name, setName] = useState(bot?.name ?? "");
  const [face, setFace] = useState<AvatarFace>(bot?.avatar ?? "Sunny");
  const [instructions, setInstructions] = useState(bot?.instructions ?? "");
  const [notes, setNotes] = useState(bot?.notes ?? "");
  const [model, setModel] = useState(bot?.model ?? "");
  const [codingModel, setCodingModel] = useState(bot?.codingModel);
  const [models, setModels] = useState<string[]>([]);
  const [modelError, setModelError] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function refreshModels() {
    setLoadingModels(true);
    setModelError("");
    try {
      const list = await loadModels();
      setModels(list);
      if (!list.length)
        setModelError("No local models found. Install one in Ollama and try again.");
    } catch (error) {
      setModelError(error instanceof Error ? error.message : "Could not load local models.");
    } finally {
      setLoadingModels(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave({
        id: bot?.id ?? crypto.randomUUID(),
        name: name.trim(),
        avatar: face,
        instructions,
        notes,
        model: model || null,
        subscription: bot?.subscription,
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
        <span>Private notes</span>
        <textarea
          className="bot-input bot-textarea"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={6000}
          rows={2}
          placeholder="Only used in private replies on this Mac"
        />
      </label>

      <div className="stack bot-field">
        <label htmlFor="bot-model">Local Ollama model</label>
        <select
          id="bot-model"
          className="bot-input"
          value={model}
          onChange={(event) => setModel(event.target.value)}
        >
          <option value="">Automatic on this Mac</option>
          {bot?.model && !models.includes(bot.model) && (
            <option value={bot.model}>{bot.model}</option>
          )}
          {models.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <p className="muted bot-hint">
          Loopy uses an installed local chat model by default. Choose one here to use it for every
          chat with this bot.
        </p>
        <div className="actions bot-model-actions">
          <button
            className="secondary"
            type="button"
            onClick={refreshModels}
            disabled={loadingModels}
          >
            {loadingModels
              ? "Checking…"
              : models.length
                ? "Refresh local models"
                : "Find local models"}
          </button>
          {models.length > 0 && (
            <span role="status" className="hint">
              {models.length} available
            </span>
          )}
        </div>
        {modelError && (
          <p className="bot-error" role="status">
            {modelError}
          </p>
        )}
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
        <button className="primary" type="submit" disabled={saving || !name.trim()}>
          {saving ? "Saving…" : "Save bot"}
        </button>
      </div>
    </form>
  );
}
