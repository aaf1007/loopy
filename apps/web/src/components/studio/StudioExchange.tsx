import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { StudioBundle, type StudioSummary, type ScopedProjectRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import {
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  BookOpenIcon,
  ChevronRightIcon,
  StarIcon,
} from "lucide-react";
import { useState } from "react";
import { randomUUID } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { NodeIcon, kinds } from "./StudioNode";
import { StudioSettingsPreview } from "./StudioRules";
import { studioTemplates } from "./studioTemplates";
import { useStudioChoice } from "./useStudioChoice";

const decode = Schema.decodeSync(Schema.fromJsonString(StudioBundle), {
  onExcessProperty: "error",
});
type Props = {
  project: ScopedProjectRef;
  summary: StudioSummary | undefined;
  disabled: boolean;
  enabled: boolean;
  open: (id: string) => void;
};
function download(bundle: StudioBundle) {
  const filename = bundle.workflows[0]!.name.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 80);
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename + ".loopy.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function StudioExchange({ project, summary, disabled, enabled, open }: Props) {
  const gt = useGT();
  const m = useMessages();
  const { projectId, environmentId } = project;
  const choice = useStudioChoice(project);
  const canImport = useAtomValue(serverEnvironment.studioImport.permissionAtom(environmentId));
  const canExport = useAtomValue(serverEnvironment.studioExport.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.studioImport, { reportFailure: false });
  const read = useAtomCommand(serverEnvironment.studioExport, { reportFailure: false });
  const [panel, setPanel] = useState<"library" | "import" | "export" | "default" | null>(null);
  const [bundle, setBundle] = useState<StudioBundle | null>(null);
  const [name, setName] = useState("");
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isDefault = !!summary && choice.prefs?.projectDefault === summary.id;
  const clearDefault = isDefault || (!summary && !!choice.prefs?.projectDefault);
  const defaultAction = clearDefault ? gt("Clear project default") : gt("Set as project default");
  const library = gt("Templates and sharing");
  const importLabel = gt("Import workflow");
  const exportLabel = gt("Export workflow");
  const start = (next: "library" | "default") => {
    choice.clear();
    setError("");
    setBundle(null);
    setPanel(next);
  };
  function preview(file: StudioBundle, action: "import" | "export") {
    setName(file.workflows[0]!.name);
    setRequestId(randomUUID());
    setBundle(file);
    setPanel(action);
    setError("");
  }
  async function load(file: File) {
    setBusy(true);
    try {
      if (file.size > 2 * 1024 * 1024) {
        setError(gt("Shared workflows must fit in 2 MiB."));
        return;
      }
      preview(decode(await file.text()), "import");
    } catch {
      setError(gt("Choose a valid Loopy Studio JSON file."));
    } finally {
      setBusy(false);
    }
  }
  async function loadSaved() {
    if (!summary || disabled || busy) return;
    setBusy(true);
    const result = await read({ environmentId, input: { projectId, id: summary.id } });
    setBusy(false);
    if (result._tag === "Success") preview(result.value, "export");
    else {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt("Could not export the workflow."));
    }
  }
  async function create() {
    if (!bundle || !name.trim() || busy) return;
    setBusy(true);
    const result = await write({
      environmentId,
      input: { projectId, bundle, requestId, name: name.trim() },
    });
    setBusy(false);
    if (result._tag === "Success") {
      setPanel(null);
      open(result.value.id);
    } else {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt("Could not import the workflow."));
    }
  }
  const configure = !!choice.prefs && choice.allowed && (!!summary || clearDefault);
  if (!canImport && !canExport && !configure) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={library}
        title={library}
        onClick={() => start("library")}
      >
        <BookOpenIcon />
        <span className="hidden lg:inline">{gt("Templates")}</span>
      </Button>
      {configure && (
        <Button
          size="sm"
          className="hidden sm:inline-flex"
          variant={isDefault ? "secondary" : "ghost"}
          title={defaultAction}
          aria-label={defaultAction}
          disabled={disabled || choice.saving}
          onClick={() => start("default")}
        >
          <StarIcon className={isDefault ? "fill-current" : undefined} />
          <span className="hidden xl:inline">
            {isDefault ? gt("Project default") : defaultAction}
          </span>
        </Button>
      )}
      <Dialog
        open={panel !== null}
        onOpenChange={(value) => {
          if (!value && !busy && !choice.saving) setPanel(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              {panel === "default"
                ? defaultAction
                : panel === "export"
                  ? exportLabel
                  : panel === "import"
                    ? importLabel
                    : library}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid min-w-0 gap-3">
              {panel === "default" ? (
                <>
                  <p className="truncate text-sm font-medium">
                    {clearDefault ? choice.prefs?.effective?.name : summary?.name}
                  </p>
                  {!enabled && !clearDefault ? (
                    <p className="text-sm">
                      {gt("Enable Workflows on this server to run saved graphs.")}{" "}
                      <Link className="underline" to="/settings/labs">
                        {gt("Open Labs")}
                      </Link>
                    </p>
                  ) : (
                    <>
                      <p className="text-sm text-muted-foreground">
                        {gt(
                          "This affects future messages in every conversation using the project default. Thread overrides and runs in progress stay as they are.",
                        )}
                      </p>
                      {choice.error && (
                        <p className="text-sm text-destructive" role="alert">
                          {choice.error}
                        </p>
                      )}
                      <Button
                        disabled={choice.saving || disabled}
                        onClick={async () => {
                          if (
                            await choice.save(
                              clearDefault || !summary
                                ? { type: "none" }
                                : { type: "workflow", id: summary.id },
                            )
                          )
                            setPanel(null);
                        }}
                      >
                        {defaultAction}
                      </Button>
                    </>
                  )}
                </>
              ) : panel === "library" ? (
                <>
                  {configure && (
                    <Button
                      variant="outline"
                      className="sm:hidden"
                      disabled={disabled || choice.saving}
                      onClick={() => start("default")}
                    >
                      <StarIcon />
                      {defaultAction}
                    </Button>
                  )}
                  {canImport && (
                    <>
                      <p className="text-sm text-muted-foreground">
                        {gt(
                          "Start with an editable copy or import a workflow. You decide when it runs.",
                        )}
                      </p>
                      {studioTemplates(m).map((template) => {
                        const item = template.workflows[0]!;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className="flex min-w-0 items-center gap-3 rounded-lg border p-3 text-left hover:bg-accent"
                            disabled={busy}
                            onClick={() => preview(template, "import")}
                          >
                            <NodeIcon kind={item.graph.nodes[0]!.kind} />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium">{item.name}</div>
                              <div className="mt-0.5 text-xs text-muted-foreground">
                                {item.graph.nodes.map((node) => node.name).join(" · ")}
                              </div>
                            </div>
                            <ChevronRightIcon className="size-4 text-muted-foreground" />
                          </button>
                        );
                      })}
                    </>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {canImport && (
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm hover:bg-accent focus-within:ring focus-within:ring-inset">
                        <ArrowUpFromLineIcon className="size-4" />
                        {importLabel}
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="sr-only"
                          disabled={busy}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (file) void load(file);
                          }}
                        />
                      </label>
                    )}
                    {canExport && summary && (
                      <Button
                        variant="outline"
                        disabled={disabled || busy}
                        onClick={() => void loadSaved()}
                      >
                        <ArrowDownToLineIcon />
                        {exportLabel}
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                bundle && (
                  <>
                    {panel === "import" && (
                      <label className="grid gap-1.5 text-sm">
                        {gt("Workflow name")}
                        <Input
                          value={name}
                          maxLength={120}
                          disabled={busy}
                          onChange={(event) => {
                            setName(event.target.value);
                            setRequestId(randomUUID());
                            setError("");
                          }}
                        />
                      </label>
                    )}
                    <p className="text-sm text-muted-foreground">
                      {panel === "import"
                        ? gt(
                            "Review the steps before saving. File links will use files in this project.",
                          )
                        : gt(
                            "Check the instructions for private text. Linked files are shared by path only. Run history stays here.",
                          )}
                    </p>
                    <div className="grid min-w-0 gap-2">
                      {bundle.workflows.map((workflow) => (
                        <div key={workflow.id} className="min-w-0 rounded-lg border px-3 py-2">
                          <p className="mb-1 truncate text-sm font-medium">{workflow.name}</p>
                          {workflow.graph.nodes.map((node) => (
                            <details key={node.id} className="text-xs">
                              <summary className="cursor-pointer py-1 break-words">
                                {m(kinds[node.kind].label)} · {node.name}
                              </summary>
                              <div className="space-y-1 py-1 pl-4 break-words whitespace-pre-wrap text-muted-foreground">
                                {node.sourcePath ??
                                  [node.text, node.detail, node.first, node.second]
                                    .filter(Boolean)
                                    .join("\n")}
                                {node.settings && (
                                  <p className="mt-1 font-medium text-foreground">
                                    <StudioSettingsPreview
                                      settings={node.settings}
                                      workflows={bundle.workflows}
                                    />
                                  </p>
                                )}
                              </div>
                            </details>
                          ))}
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Button variant="outline" disabled={busy} onClick={() => start("library")}>
                        {gt("Back")}
                      </Button>
                      {panel === "import" ? (
                        <Button disabled={busy || !name.trim()} onClick={() => void create()}>
                          {gt("Create workflow")}
                        </Button>
                      ) : (
                        <Button
                          onClick={() => {
                            download(bundle);
                            setPanel(null);
                          }}
                        >
                          {gt("Download JSON")}
                        </Button>
                      )}
                    </div>
                  </>
                )
              )}
              {error && (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              )}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
