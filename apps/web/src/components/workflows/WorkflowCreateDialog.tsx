import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ModelSelection, ProjectId, StudioBundle } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  ChevronRightIcon,
  FileCode2Icon,
  LayoutTemplateIcon,
  SquareDashedIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { requestConfirmDialog } from "~/confirmDialog";
import { useProject } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentShellStatus } from "~/state/shell";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { StudioImportForm, StudioTemplateList } from "../studio/StudioImport";
import { missingModel, StudioModelPicker, useStudioModels } from "../studio/StudioModels";
import { unsavedDraft, type StudioIntent } from "../studio/studioLibrary";
import { useStudioLibrary } from "../studio/useStudioLibrary";

type Props = { environmentId: EnvironmentId; projectId: ProjectId; onClose: () => void };
type Step = "choose" | "describe" | "template";

/** The first free name, counting up from `base`, among the project's active workflows. */
function freeName(base: string, taken: ReadonlySet<string>) {
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}

function Choice({
  icon,
  title,
  description,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="group flex min-w-0 items-center gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card text-muted-foreground shadow-xs/5 group-hover:text-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/**
 * Starts a workflow in a project: a blank canvas, a draft from Ask Agent, a template, or the
 * server's TypeScript definitions. Visual workflows open in the editor whether or not Labs runs
 * them.
 */
export function WorkflowCreateDialog({ environmentId, projectId, onClose }: Props) {
  const gt = useGT();
  const navigate = useNavigate();
  const project = scopeProjectRef(environmentId, projectId);
  const title = useProject(project)?.title;
  const server =
    useEnvironments().environments.find((e) => e.environmentId === environmentId)?.label ??
    environmentId;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const live = useEnvironmentShellStatus(environmentId) === "live";
  const writable = useAtomValue(serverEnvironment.studioWrite.permissionAtom(environmentId));
  const canAsk = useAtomValue(serverEnvironment.studioAsk.permissionAtom(environmentId));
  const canImport = useAtomValue(serverEnvironment.studioImport.permissionAtom(environmentId));
  const models = useStudioModels(environmentId, projectId);
  const { book, state } = useStudioLibrary(project);
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState<Step>("choose");
  const [template, setTemplate] = useState<StudioBundle | null>(null);
  const [text, setText] = useState("");
  const [model, setModel] = useState<ModelSelection>();
  const caps = config?.environment.capabilities;
  const readOnly = live && !writable;
  const unsaved = unsavedDraft(state);
  const askModels = caps?.studioModels ? models.ask : undefined;
  const modelGone = !!askModels && missingModel(askModels, model);
  const taken = new Set(state.items?.filter((s) => !s.archived).map((s) => s.name));
  // A blank draft lives in this window, so it works offline and on servers that cannot save.
  const scratch = !readOnly;
  const describe = live && writable && canAsk && caps?.studioAgent === true;
  const templates =
    live && writable && canImport && caps?.studioStorage === true && caps.studioChoices === true;
  const typescript = config?.settings.workflowsEnabled === true;
  const unavailable = !live ? gt("Reconnect to use this.") : gt("Update this server to use this.");

  function close() {
    setOpen(false);
  }
  function openEditor(id: string) {
    book.remember(id);
    void navigate({
      to: "/studio",
      search: { env: environmentId, project: projectId, ...(id ? { workflow: id } : {}) },
    });
    close();
  }
  async function startBlank(intent?: Omit<StudioIntent, "id">) {
    if (
      unsaved &&
      !(await (requestConfirmDialog(
        gt("Discard the unsaved draft? It was only kept in this window."),
        { variant: "destructive" },
      ) ?? Promise.resolve(false)))
    )
      return;
    book.discard("");
    if (intent) book.request({ id: "", ...intent });
    openEditor("");
  }
  function chooseTemplate() {
    if (!state.items) void book.refresh();
    setStep("template");
  }
  function submitDescription() {
    const question = text.trim();
    if (!question || modelGone) return;
    void startBlank({ question, ...(model ? { model } : {}) });
  }

  const back = (
    <Button
      type="button"
      variant="outline"
      onClick={() => {
        setTemplate(null);
        setStep("choose");
      }}
    >
      {gt("Back")}
    </Button>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {step === "describe"
              ? gt("Describe with AI")
              : step === "template"
                ? gt("Use a template")
                : gt("New workflow")}
          </DialogTitle>
          <DialogDescription>
            {step === "describe"
              ? gt(
                  "An agent drafts the steps on a blank canvas. Nothing changes until you apply them.",
                )
              : step === "template"
                ? gt("Start with an editable copy. You decide when it runs.")
                : title
                  ? `${title} · ${server}`
                  : server}
          </DialogDescription>
        </DialogHeader>
        {step === "describe" ? (
          <>
            <DialogPanel>
              <form
                id="workflow-describe"
                className="grid gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitDescription();
                }}
              >
                <Textarea
                  autoFocus
                  rows={4}
                  maxLength={4000}
                  aria-label={gt("What should this workflow do?")}
                  placeholder={gt(
                    "For example: plan the change, ask me to approve it, implement it, then have a second agent review the result.",
                  )}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      submitDescription();
                    }
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  {[
                    gt("Draft a spec, ask for approval, then implement"),
                    gt("Implement the request, then have a second agent review it"),
                  ].map((example) => (
                    <button
                      type="button"
                      key={example}
                      className="rounded-xl border px-3 py-1.5 text-left text-xs hover:bg-accent"
                      onClick={() => setText(example)}
                    >
                      {example}
                    </button>
                  ))}
                </div>
                {askModels && (
                  <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    <span className="shrink-0">{gt("Model")}</span>
                    <StudioModelPicker
                      catalog={askModels}
                      label={gt("Ask Agent model")}
                      value={model}
                      fallback={askModels.fallback}
                      disabled={false}
                      change={setModel}
                    />
                  </div>
                )}
                {modelGone && (
                  <p role="alert" className="text-xs text-destructive">
                    {gt("This model’s provider is unavailable here. Choose another model.")}
                  </p>
                )}
              </form>
            </DialogPanel>
            <DialogFooter>
              {back}
              <Button type="submit" form="workflow-describe" disabled={!text.trim() || modelGone}>
                <BotIcon />
                {gt("Draft workflow")}
              </Button>
            </DialogFooter>
          </>
        ) : step === "template" ? (
          <DialogPanel>
            {template ? (
              <StudioImportForm
                project={project}
                bundle={template}
                name={freeName(template.workflows[0]!.name, taken)}
                back={() => setTemplate(null)}
                created={(summary) => openEditor(summary.id)}
              />
            ) : (
              <div className="grid min-w-0 gap-2">
                <StudioTemplateList disabled={false} pick={setTemplate} />
                <div className="pt-2">{back}</div>
              </div>
            )}
          </DialogPanel>
        ) : (
          <DialogPanel>
            {readOnly ? (
              <p role="status" className="rounded-lg border bg-muted/50 px-3 py-2 text-sm">
                {gt("You can view workflows on this server but not create them.")}
              </p>
            ) : (
              unsaved && (
                <div className="flex items-center gap-3 rounded-lg border bg-muted/50 py-2 ps-3 pe-2 text-sm">
                  <span className="min-w-0 flex-1">
                    {gt("You have an untitled draft that is only kept in this window.")}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => openEditor("")}>
                    {gt("Open draft")}
                  </Button>
                </div>
              )
            )}
            <div className="grid gap-2">
              <Choice
                icon={<SquareDashedIcon />}
                title={gt("Start from scratch")}
                description={gt("Open a blank canvas and add steps yourself.")}
                disabled={!scratch}
                onClick={() => void startBlank()}
              />
              <Choice
                icon={<BotIcon />}
                title={gt("Describe with AI")}
                description={
                  describe || readOnly
                    ? gt("Say what should happen. An agent drafts the steps for you to review.")
                    : unavailable
                }
                disabled={!describe}
                onClick={() => setStep("describe")}
              />
              <Choice
                icon={<LayoutTemplateIcon />}
                title={gt("Use a template")}
                description={
                  templates || readOnly
                    ? gt("Start from an editable copy of a common workflow.")
                    : unavailable
                }
                disabled={!templates}
                onClick={chooseTemplate}
              />
            </div>
            <div className="grid gap-2 border-t pt-4">
              <h3 className="text-xs font-medium text-muted-foreground">
                {gt("Advanced", { $context: "section heading, expert options" })}
              </h3>
              <Choice
                icon={<FileCode2Icon />}
                title={gt("Write in TypeScript")}
                description={gt("Edit definition files that apply to every project on {server}.", {
                  server,
                })}
                disabled={!typescript}
                onClick={() => {
                  void navigate({
                    to: "/workflows",
                    search: { env: environmentId, definitions: true },
                  });
                  close();
                }}
              />
              {!typescript && (
                <p className="text-xs text-muted-foreground">
                  <T>
                    Turn on Workflows for <Var>{server}</Var> in{" "}
                    <Link
                      to="/settings/labs"
                      className="underline underline-offset-2"
                      onClick={close}
                    >
                      Settings → Labs
                    </Link>{" "}
                    to write them in TypeScript.
                  </T>
                </p>
              )}
            </div>
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}
