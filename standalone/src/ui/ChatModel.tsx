import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, ChevronDown, Cloud, Laptop, RefreshCw } from "lucide-react";
import {
  engineNames,
  statusText,
  type Account,
  type Engine,
  type Subscription,
} from "../engine.ts";
import type { Bot } from "../domain.ts";
import { Dialog, errorMessage, run, value } from "./shared.tsx";

export function modelLabel(bot: Bot) {
  const current = bot.subscription;
  if (!current) return "Ollama · " + (bot.model || "On this Mac");
  const name = engineNames[current.engine];
  const model = current.model
    ?.replace(/^gpt-/i, "GPT-")
    .replace(
      /-(luna|sol|astra|terra)$/i,
      (_, family: string) => " " + family[0]!.toUpperCase() + family.slice(1),
    );
  return name + " · " + (model ? model[0]!.toUpperCase() + model.slice(1) : "Default");
}

export function ModelButton({ bot, open }: { bot: Bot; open: () => void }) {
  const name = modelLabel(bot);
  return (
    <button className="chat-model" aria-label={"Chat model, " + name} onClick={open}>
      {bot.subscription ? <Cloud /> : <Laptop />}
      <span className="truncate">{name}</span>
      <ChevronDown />
    </button>
  );
}

function Setup({ account, refresh }: { account: Account; refresh: () => void }) {
  const active = useRef(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const cli = account.engine === "codex" ? "Codex" : "Claude Code";
  useEffect(
    () => () => {
      if (active.current) void window.loopy.stopLogin();
      active.current = false;
    },
    [],
  );
  async function signIn() {
    if (starting) return;
    setStarting(true);
    active.current = true;
    setError("");
    try {
      value(await window.loopy.startLogin(account.engine));
      if (active.current) refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      active.current = false;
      setStarting(false);
    }
  }
  return (
    <div className="stack bot-field">
      {starting && (
        <p className="hint" role="status">
          Complete sign-in in the browser opened by {cli}.
        </p>
      )}
      <div className="actions">
        {account.state === "signedOut" &&
          (starting ? (
            <button type="button" className="secondary" onClick={refresh}>
              Cancel sign-in
            </button>
          ) : (
            <button type="button" className="secondary" onClick={() => void signIn()}>
              Sign in through {cli}
            </button>
          ))}
        <button
          type="button"
          className="inline-action"
          onClick={() =>
            void window.loopy
              .setupGuide(account.engine)
              .then(value)
              .catch((e) => setError(errorMessage(e)))
          }
        >
          {cli} setup guide
        </button>
      </div>
      {error && (
        <p role="alert">
          {error} {account.state === "signedOut" && statusText(account)}
        </p>
      )}
    </div>
  );
}

export function useChatModel(bot?: Bot, suggest?: Engine) {
  const [model, setModel] = useState(bot?.model ?? "");
  const [subscription, setSubscription] = useState<Subscription | undefined>(
    bot?.subscription ?? (suggest && { engine: suggest, model: null, shareNotes: false }),
  );
  const [account, setAccount] = useState<Account>();
  const engine = subscription?.engine;
  useEffect(() => {
    if (!engine || account) return;
    let current = true;
    // Account status is owned by the locally installed agent and can change outside Loopy.
    void window.loopy
      .account(engine)
      .then(value)
      .catch((): Account => ({ engine, state: "unknown", models: [] }))
      .then((result) => {
        if (current) setAccount(result);
      });
    return () => {
      current = false;
    };
  }, [engine, account]);
  function choose(next?: Engine) {
    if (engine === next) return;
    setAccount(undefined);
    setSubscription(
      !next
        ? undefined
        : next === bot?.subscription?.engine
          ? bot.subscription
          : { engine: next, model: null, shareNotes: false },
    );
  }
  const ready = !subscription || (account?.engine === engine && account?.state === "signedIn");
  const fields = (
    <div className="stack bot-field">
      <div className="engines" role="group" aria-label="Chat provider">
        {(["codex", "claude", undefined] as const).map((item) => (
          <button
            key={item ?? "ollama"}
            type="button"
            aria-pressed={item === engine}
            onClick={() => choose(item)}
          >
            {item ? engineNames[item] : "Ollama"}
          </button>
        ))}
      </div>
      {subscription ? (
        <>
          <div className="check-account">
            <span role="status">
              {account?.state === "signedIn" && <CheckCircle2 />}
              {account?.state === "signedOut"
                ? "Sign in to use your subscription."
                : account
                  ? statusText(account)
                  : "Checking sign-in…"}
            </span>
            <button
              type="button"
              aria-label="Check again"
              disabled={!account}
              onClick={() => {
                setAccount(undefined);
              }}
            >
              <RefreshCw /> Check again
            </button>
          </div>
          {account && account.state !== "signedIn" && (
            <Setup key={account.engine} account={account} refresh={() => setAccount(undefined)} />
          )}
          {account?.state === "signedIn" && (
            <>
              <label htmlFor="chat-model">Model</label>
              <select
                className="bot-input"
                id="chat-model"
                value={subscription.model ?? ""}
                onChange={(e) =>
                  setSubscription({ ...subscription, model: e.target.value || null })
                }
              >
                <option value="">Provider default</option>
                {subscription.model && !account.models.some((m) => m.id === subscription.model) && (
                  <option value={subscription.model}>{subscription.model}</option>
                )}
                {account.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <label className="share-notes">
                <input
                  type="checkbox"
                  checked={subscription.shareNotes}
                  onChange={(e) =>
                    setSubscription({ ...subscription, shareNotes: e.target.checked })
                  }
                />
                Share this bot’s saved notes
              </label>
              <p className="muted bot-hint">
                {engineNames[subscription.engine]} receives this bot’s instructions and recent
                messages and attachments sent through this provider in the current chat. Your plan’s
                usage limits apply.
              </p>
            </>
          )}
        </>
      ) : (
        <LocalModel model={model} setModel={setModel} />
      )}
    </div>
  );
  return { ready, fields, settings: { model: model || null, subscription } };
}

function LocalModel({ model, setModel }: { model: string; setModel: (name: string) => void }) {
  const [models, setModels] = useState<string[]>([]);
  const [modelError, setModelError] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);

  async function refreshModels() {
    setLoadingModels(true);
    setModelError("");
    try {
      const list = value(await window.loopy.models());
      setModels(list);
      if (!list.length)
        setModelError("No local models found. Install one in Ollama and try again.");
    } catch (error) {
      setModelError(error instanceof Error ? error.message : "Could not load local models.");
    } finally {
      setLoadingModels(false);
    }
  }

  return (
    <div className="stack bot-field">
      <label htmlFor="bot-model">Local Ollama model</label>
      <select
        id="bot-model"
        className="bot-input"
        value={model}
        onChange={(event) => setModel(event.target.value)}
      >
        <option value="">Automatic on this Mac</option>
        {model && !models.includes(model) && <option value={model}>{model}</option>}
        {models.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
      <p className="muted bot-hint">
        Ollama uses an installed model on this Mac. Chat messages and attached text stay local.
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
  );
}

export function ChatModelDialog({
  bot,
  close,
  suggest,
}: {
  bot: Bot;
  close: () => void;
  suggest?: Engine;
}) {
  const { fields, settings, ready } = useChatModel(bot, suggest);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    try {
      await run({ type: "saveBot", bot: { ...bot, ...settings } });
      close();
    } catch (error) {
      setError(errorMessage(error));
      setSaving(false);
    }
  }
  return (
    <Dialog title={bot.name + "’s chat model"} close={close}>
      <form className="stack" onSubmit={save}>
        {fields}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={saving || !ready} type="submit">
            {saving
              ? "Saving…"
              : "Use " +
                (settings.subscription ? engineNames[settings.subscription.engine] : "Ollama")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
