import { useState, type FormEvent } from "react";
import { ArrowUpRight, Check, Laptop, LockKeyhole, Unplug } from "lucide-react";
import type { HostView } from "../domain.ts";
import { errorMessage, run, value } from "./shared.tsx";

export function Connection({
  host,
  close,
  disconnect,
}: {
  host: HostView;
  close: () => void;
  disconnect: () => void;
}) {
  const [input, setInput] = useState(host.endpoint ?? "");
  const [warning, setWarning] = useState("");
  const [busy, setBusy] = useState(false);
  const waiting = host.state === "connecting";
  async function find() {
    setBusy(true);
    try {
      setInput(value(await window.loopy.localT3()));
      setWarning("");
    } catch (error) {
      setWarning(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!input.trim() || busy || waiting) return;
    setWarning("");
    try {
      await run({ type: "connect", endpoint: input.trim() });
    } catch (error) {
      setWarning(errorMessage(error));
    }
  }
  if (host.state === "connected")
    return (
      <div className="stack">
        <div className="connection-summary">
          <span className="connected">
            <Check size={18} />
          </span>
          <div>
            <strong>{host.label || "T3 Code"}</strong>
            <p className="muted">
              T3 {host.version} · {host.canWrite ? "Read and send" : "Read only"}
            </p>
          </div>
        </div>
        <p className="address">{host.endpoint}</p>
        <p className="muted">
          New tasks use supervised mode. To change access, disconnect and sign in again.
        </p>
        <div className="actions">
          <button className="danger" onClick={disconnect}>
            <Unplug />
            Disconnect
          </button>
          <button className="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    );
  if (waiting)
    return (
      <div className="stack">
        <p>
          {host.endpoint
            ? "Reconnecting to T3…"
            : "Approve Loopy Bots in your browser, then return here."}
        </p>
        <p className="muted">
          Choose Supervised to start and reply to tasks, or Read only to follow existing threads.
        </p>
        <div className="actions">
          <button
            className="secondary"
            onClick={host.endpoint ? close : () => void run({ type: "cancelConnect" })}
          >
            {host.endpoint ? "Close" : "Cancel sign-in"}
          </button>
        </div>
      </div>
    );
  return (
    <form className="stack" onSubmit={connect}>
      <p>
        In T3 Code, open <strong>Settings → Sharing &amp; access</strong> and choose{" "}
        <strong>Copy MCP URL</strong>.
      </p>
      <label className="field">
        <span>MCP URL</span>
        <input
          data-focus
          type="url"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setWarning("");
          }}
          placeholder="http://localhost:3773/mcp"
          required
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <button type="button" className="inline-action" onClick={find} disabled={busy}>
        <Laptop />
        {busy ? "Looking…" : "Find T3 on this Mac"}
      </button>
      <div className="notice">
        <LockKeyhole />
        <p>
          Access covers this T3 environment, including other projects. Choose{" "}
          <strong>Supervised</strong> to run tasks. Loopy only sends the task you review.
        </p>
      </div>
      {(warning || host.error) && <p role="alert">{warning || host.error}</p>}
      <div className="actions">
        {(host.state === "expired" || host.state === "offline") && (
          <button className="danger" type="button" onClick={disconnect}>
            Disconnect
          </button>
        )}
        {host.state === "offline" && (
          <button type="button" className="secondary" onClick={() => void run({ type: "retry" })}>
            Retry
          </button>
        )}
        <button className="primary" disabled={!input.trim() || busy}>
          Connect in browser
          <ArrowUpRight />
        </button>
      </div>
    </form>
  );
}
