import { useState } from "react";
import { Download, PencilLine } from "lucide-react";
import { versions, type FileMessage } from "../documents.ts";
import type { PrivateMessage } from "../domain.ts";
import { engineNames } from "../engine.ts";
import { RichText } from "./Conversation.tsx";
import { Dialog, clock, errorMessage, value } from "./shared.tsx";
import "./files.css";

export function FileView({
  file,
  messages,
  close,
  revise,
  blocked,
}: {
  file: FileMessage;
  messages: PrivateMessage[];
  close: () => void;
  revise: (file: FileMessage) => void;
  blocked?: string;
}) {
  const files = versions(messages, file);
  const [id, setId] = useState(file.id);
  const current = files.find((m) => m.id === id) ?? file;
  const { document } = current;
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  async function save() {
    setSaving(true);
    setError("");
    try {
      if (value(await window.loopy.saveDocument(current.id))) setSaved(current.id);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog title={document.name} close={close}>
      <div className="stack file-view">
        <div className="between">
          <span className="hint">
            {current.engine ? engineNames[current.engine] : "Ollama"} · {clock(current.createdAt)}
          </span>
          {files.length > 1 && (
            <select
              className="bot-input"
              aria-label="File version"
              value={current.id}
              disabled={saving}
              onChange={(e) => {
                setId(e.target.value);
                setError("");
              }}
            >
              {files.map((item, i) => (
                <option key={item.id} value={item.id}>
                  Version {i + 1}
                  {i === files.length - 1 ? " · Latest" : ""}
                </option>
              ))}
            </select>
          )}
        </div>
        <article key={current.id} className="document-body">
          {document.name.toLowerCase().endsWith(".md") ? (
            <RichText text={document.text} />
          ) : (
            <div className="plain">{document.text}</div>
          )}
        </article>
        {error && <p role="alert">{error}</p>}
        {saved === current.id && (
          <p className="hint" role="status">
            Copy saved on this Mac.
          </p>
        )}
        {blocked && <p className="hint">{blocked}</p>}
        <div className="actions">
          <button
            className="secondary"
            disabled={saving || !!blocked}
            onClick={() => revise(current)}
          >
            <PencilLine />
            Revise
          </button>
          <button className="primary" disabled={saving} onClick={() => void save()}>
            <Download />
            Save a copy
          </button>
        </div>
      </div>
    </Dialog>
  );
}
