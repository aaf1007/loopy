import { observeResize } from "~/lib/observeResize";
import { randomUUID } from "~/lib/utils";
import {
  studioContextLimit,
  type ModelSelection,
  type StudioAskInput,
  type StudioProposal,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ArrowUpIcon,
  MessagesSquareIcon,
  PlusIcon,
  BotIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { stepLabel } from "./StudioInspector";
import { kinds, portLabel, NodeIcon } from "./StudioNode";
import { missingModel, StudioModelPicker, type StudioModels } from "./StudioModels";
import { StudioSettingsPreview, type StudioProcesses } from "./StudioRules";
import { graphChanges, proposeGraph, sameSettings } from "./studioProposal.logic";
import type { Graph, Step, Edit, Link } from "./studio.logic";
import type { StudioIntent } from "./studioLibrary";

/** A question handed over by the New Workflow dialog, and how to claim it exactly once. */
export type StudioAgentIntent = { value: StudioIntent; take: (intent: StudioIntent) => boolean };
export type AskStudio = (
  input: Omit<StudioAskInput, "projectId">,
  signal: AbortSignal,
) => Promise<StudioProposal | null>;

type Pending = { base: Graph; graph: Graph };
type Exchange = { id: string; question: string; answer: string };
export function useStudioAgent(base: Graph) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [original, setOriginal] = useState(false);
  // Kept while this editor is open. Without a choice, the project's text generation model answers.
  const [model, setModel] = useState<ModelSelection>();
  const stale = !!pending && pending.base !== base;
  const preview = open && !original && !stale ? pending?.graph : undefined;
  function show(node?: Step) {
    setFocus(node?.id ?? null);
    setOpen(true);
    setOriginal(false);
  }
  function propose(value: Pending | null) {
    setPending(value);
    setOriginal(false);
  }
  return {
    open,
    show,
    close: () => setOpen(false),
    focus,
    focusNode: setFocus,
    stale,
    pending,
    propose,
    preview,
    setOriginal,
    model,
    setModel,
  };
}

export function StudioAgentPanel({
  chat,
  processes,
  models,
  ask,
  base,
  apply,
  close,
  disabled,
  intent,
}: {
  chat: ReturnType<typeof useStudioAgent>;
  processes: StudioProcesses | undefined;
  models: StudioModels["ask"] | undefined;
  ask: AskStudio;
  base: Graph;
  apply: (action: Edit) => void;
  close: () => void;
  disabled: boolean;
  intent?: StudioAgentIntent | undefined;
}) {
  const gt = useGT();
  const [turns, setTurns] = useState<Exchange[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [request, setRequest] = useState<{ question: string; controller: AbortController } | null>(
    null,
  );
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { open, focus, stale, pending, preview, propose } = chat;
  const graph = pending && !stale ? pending.graph : base;
  const node = graph.nodes.find((step) => step.id === focus);
  const tooLarge = open && JSON.stringify(graph).length > studioContextLimit;
  const unavailable = !!models && missingModel(models, chat.model);
  const blocked = disabled || !!request || tooLarge || unavailable;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort the remote request when this editor is disposed.
  useEffect(() => () => request?.controller.abort(), [request]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restore composer focus on open and keep the latest response in view.
  useLayoutEffect(() => {
    if (!open) return;
    if (!request) input.current?.focus({ preventScroll: true });
    const list = log.current;
    if (!list) return;
    const revealLatest = () => {
      const latest = list.querySelector<HTMLElement>('[role="log"] > div:last-child');
      list.scrollTop =
        request || !latest || list.querySelector('[role="alert"]')
          ? list.scrollHeight
          : latest.offsetTop - 12;
    };
    revealLatest();
    return observeResize(list, revealLatest);
  }, [open, request]);

  async function send(intent?: Pick<StudioIntent, "question" | "model">) {
    const question = intent ? intent.question : text.trim();
    const model = intent ? intent.model : chat.model;
    const past = intent ? [] : turns;
    if (blocked || !question) return;
    const controller = new AbortController();
    setError("");
    setRequest({ question, controller });
    const reply = await ask(
      {
        graph,
        focus: node?.id ?? null,
        history: past.slice(-6).map(({ question, answer }) => ({ question, answer })),
        question,
        ...(model ? { modelSelection: model } : {}),
      },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    setRequest(null);
    if (!reply) {
      setError(
        model
          ? gt(
              "Couldn’t get a reply from the chosen model. Check the connection and its provider, or choose another model.",
            )
          : gt(
              "Couldn’t get a reply. Check the connection and text generation model, then try again.",
            ),
      );
      return;
    }
    const next = proposeGraph(graph, reply, { original: base, processes });
    if (!next) {
      setError(
        gt("The proposed changes don’t form a valid workflow. Try rephrasing your request."),
      );
      return;
    }
    setText("");
    setTurns([...past.slice(-29), { id: randomUUID(), question, answer: reply.message }]);
    if (next !== graph || stale) {
      const changed = Object.values(graphChanges(base, next)).some((items) => items.length);
      propose(changed ? { base, graph: next } : null);
    }
  }
  /** Start over with a question from the New Workflow dialog, sending it when it can go now. */
  function begin(value: StudioIntent) {
    chat.show();
    chat.setModel(value.model);
    setTurns([]);
    setError("");
    propose(null);
    if (disabled || (!!models && missingModel(models, value.model))) setText(value.question);
    else void send(value);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Claim the question the New Workflow dialog queued for this canvas; the library hands it out once.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- The question comes from the library outside React, and only once.
    if (intent?.take(intent.value)) begin(intent.value);
  });
  function cancel() {
    request?.controller.abort();
    setRequest(null);
  }
  function reset() {
    cancel();
    setText("");
    setTurns([]);
    setError("");
    propose(null);
    input.current?.focus();
  }
  const title = gt("Ask Agent");
  const context = node ? stepLabel(graph, node) : gt("Entire workflow");
  if (!open) return null;
  return (
    <aside
      aria-label={title}
      className="flex h-[64%] min-h-0 flex-col border-t bg-background text-sm @min-[720px]:h-auto @min-[720px]:w-96 @min-[720px]:shrink-0 @min-[720px]:border-t-0 @min-[720px]:border-l"
    >
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <BotIcon className="size-4 text-primary" />
        <h2 className="flex-1 font-medium">{title}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt("New chat")}

          disabled={!!request || !!pending}
          onClick={reset}
        >
          <PlusIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label={gt("Close chat")} onClick={close}>
          <XIcon />
        </Button>
      </div>
      <div
        ref={log}
        className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 wrap-anywhere"
      >
        {!turns.length && !request && (
          <div className="my-auto grid gap-3 py-2">
            <MessagesSquareIcon className="size-5 text-muted-foreground" />
            <h3 className="font-medium">
              {node
                ? gt("What would you change about this node?")
                : gt("How should this workflow work?")}
            </h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {models
                ? gt(
                    "The selected model gets the workflow and recent messages. Review edits here before applying them. Linked files stay unchanged.",
                  )
                : gt(
                    "Your text generation model gets the workflow and recent messages. Review edits here before applying them. Linked files stay unchanged.",
                  )}
            </p>
            {(node
              ? [
                  gt("Explain this step and its connections"),
                  gt("Suggest clearer instructions for this step"),
                ]
              : [
                  gt("Draft a spec, ask for approval, then implement"),
                  gt("Add a review loop before release"),
                ]
            ).map((example) => (
              <button
                type="button"
                key={example}
                className="rounded-xl border px-3 py-2 text-left text-xs hover:bg-accent"
                onClick={() => {
                  setText(example);
                  input.current?.focus();
                }}
              >
                {example}
              </button>
            ))}
          </div>
        )}
        <div role="log" className="grid shrink-0 gap-4 whitespace-pre-wrap">
          {turns.map((turn) => (
            <div className="grid gap-3" key={turn.id}>
              <p className="ml-6 justify-self-end rounded-2xl bg-muted px-3 py-2">
                {turn.question}
              </p>
              <p className="leading-relaxed">{turn.answer}</p>
            </div>
          ))}
          {request && (
            <>
              <p className="ml-6 justify-self-end rounded-2xl bg-muted px-3 py-2">
                {request.question}
              </p>
              <p role="status" className="text-xs text-muted-foreground">
                {gt("Thinking…")}
              </p>
            </>
          )}
        </div>
        {pending && !stale && !request && <ChangeList {...pending} processes={processes} />}
        {stale && (
          <p role="alert" className="text-xs text-warning-foreground">
            {gt("The canvas changed. Ask again to use the current version.")}
          </p>
        )}
        {tooLarge && (
          <p role="alert" className="text-xs text-warning-foreground">
            {gt("This workflow is too large for Ask Agent.")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      {pending && (
        <div className="flex flex-wrap items-center gap-2 border-t px-3 pt-3">
          {!stale && (
            <Button variant="ghost" size="xs" onClick={() => chat.setOriginal(!!preview)}>
              {preview ? gt("View original") : gt("Preview")}
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" disabled={!!request} onClick={() => propose(null)}>
              {gt("Discard")}
            </Button>
            <Button
              size="sm"
              disabled={disabled || stale || !!request}
              onClick={() => {
                apply({ type: "proposal", ...pending });
                propose(null);
                close();
              }}
            >
              {gt("Apply changes")}
            </Button>
          </div>
        </div>
      )}
      <div className="grid gap-2 p-3">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{context}</span>
          {node && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Entire workflow")}
              disabled={!!request}
              onClick={() => chat.show()}
            >
              <XIcon />
            </Button>
          )}
        </div>
        <Textarea
          ref={input}
          rows={2}
          size="sm"
          maxLength={4000}
          aria-label={gt("Message")}
          placeholder={
            pending && !stale
              ? gt("Ask for a revision…")
              : gt("Describe a change or ask a question…")
          }
          readOnly={!!request}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {unavailable && (
          <p role="alert" className="text-xs text-destructive">
            {gt("This model’s provider is unavailable here. Choose another model.")}
          </p>
        )}
        <div className="flex items-center justify-end gap-2">
          {models && (
            <div className="mr-auto min-w-0">
              <StudioModelPicker
                catalog={models}
                label={gt("Ask Agent model")}
                value={chat.model}
                fallback={models.fallback}
                disabled={disabled || !!request}
                change={chat.setModel}
              />
            </div>
          )}
          {request ? (
            <Button variant="outline" size="sm" onClick={cancel}>
              <SquareIcon />
              {gt("Stop")}
            </Button>
          ) : (
            <Button size="sm" onClick={() => void send()} disabled={blocked || !text.trim()}>
              <ArrowUpIcon />
              {gt("Send")}
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
}

function ChangeList({
  base,
  graph,
  processes,
}: Pending & { processes: StudioProcesses | undefined }) {
  const gt = useGT();
  const m = useMessages();
  const { added, removed, updated, connected, disconnected } = graphChanges(base, graph);
  function row(step: Step, status: string, previous?: Step) {
    const fields = (["name", "text", "detail", "first", "second"] as const).filter((field) =>
      previous ? previous[field] !== step[field] : step[field] && field !== "name",
    );
    return (
      <details
        open={!!previous && updated.length === 1}
        key={step.id + status}
        className="border-b p-2 last:border-0"
      >
        <summary className="cursor-pointer">
          <span className="inline-flex max-w-[90%] items-center gap-2 align-middle">
            <NodeIcon kind={step.kind} />
            <span>
              <span className="block text-2xs text-muted-foreground">
                {status} · {m(kinds[step.kind].label)}
              </span>
              {step.name}
            </span>
          </span>
        </summary>
        <div className="grid gap-1 px-1 pt-2 whitespace-pre-wrap">
          {step.sourcePath}
          {!sameSettings(previous?.settings, step.settings) && (
            <div>
              <div className="text-2xs text-muted-foreground">{gt("Settings")}</div>
              {previous?.settings && (
                <del className="block text-destructive">
                  <StudioSettingsPreview
                    settings={previous.settings}
                    workflows={processes?.items}
                  />
                </del>
              )}
              <span className="block">
                <StudioSettingsPreview settings={step.settings} workflows={processes?.items} />
              </span>
            </div>
          )}
          {fields.map((field) => (
            <div key={field}>
              <div className="text-2xs text-muted-foreground">
                {
                  {
                    name: gt("Name"),
                    text: m(kinds[step.kind].body),
                    detail: gt("Details"),
                    first: gt("First outcome"),
                    second: gt("Second outcome"),
                  }[field]
                }
              </div>
              {previous?.[field] && <del className="block text-destructive">{previous[field]}</del>}
              {step[field] && <span className="block">{step[field]}</span>}
            </div>
          ))}
        </div>
      </details>
    );
  }
  function route(g: Graph, link: Link, add: boolean) {
    const from = g.nodes.find((n) => n.id === link.from)!;
    const to = g.nodes.find((n) => n.id === link.to)!;
    return (
      <div key={`${link.from}/${link.port}/${link.to}`} className="border-b p-2 last:border-0">
        <span className={add ? "text-success-foreground" : "text-destructive"}>
          {add ? gt("Connect") : gt("Disconnect")}
        </span>{" "}
        · {portLabel(from, link.port, m)}
        <div className="mt-1">
          {stepLabel(g, from)} → {stepLabel(g, to)}
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-xl border bg-card text-xs">
      <h3 className="border-b p-3 font-medium">{gt("Proposed changes")}</h3>
      {removed.map((step) => row(step, gt("Remove")))}
      {updated.map((step) =>
        row(
          step,
          gt("Edit"),
          base.nodes.find((n) => n.id === step.id),
        ),
      )}
      {added.map((step) => row(step, gt("Add")))}
      {disconnected.map((link) => route(base, link, false))}
      {connected.map((link) => route(graph, link, true))}
    </div>
  );
}
