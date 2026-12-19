import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { StudioBundle, type StudioSummary, type ScopedProjectRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowDownToLineIcon, ArrowUpFromLineIcon, BookOpenIcon, StarIcon } from "lucide-react";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { StudioBundlePreview, StudioImportForm, StudioTemplateList } from "./StudioImport";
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
  const { projectId, environmentId } = project;
  const choice = useStudioChoice(project);
  const canImport = useAtomValue(serverEnvironment.studioImport.permissionAtom(environmentId));
  const canExport = useAtomValue(serverEnvironment.studioExport.permissionAtom(environmentId));
  const read = useAtomCommand(serverEnvironment.studioExport, { reportFailure: false });
  const [panel, setPanel] = useState<"library" | "import" | "export" | "default" | null>(null);
  const [bundle, setBundle] = useState<StudioBundle | null>(null);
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
    setBundle(file);
    setPanel(action);
    setError("");
  }
  async function load(file: File) {
    if (file.size > 2 * 1024 * 1024) {
      setError(gt("Shared workflows must fit in 2 MiB."));
      return;
    }
    setBusy(true);
    try {
      preview(decode(await file.text()), "import");
    } catch {
      setError(gt("Choose a valid Loopy workflow JSON file."));
    }
    setBusy(false);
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
                      <StudioTemplateList
                        disabled={busy}
                        pick={(template) => preview(template, "import")}
                      />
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
              ) : panel === "import" ? (
                bundle && (
                  <StudioImportForm
                    project={project}
                    bundle={bundle}
                    name={bundle.workflows[0]!.name}
                    back={() => start("library")}
                    created={(summary) => {
                      setPanel(null);
                      open(summary.id);
                    }}
                  />
                )
              ) : (
                bundle && (
                  <>
                    <p className="text-sm text-muted-foreground">
                      {gt(
                        "Check the instructions for private text. Linked files are shared by path only. Run history stays here.",
                      )}
                    </p>
                    <StudioBundlePreview bundle={bundle} />
                    <div className="flex items-center justify-end gap-2">
                      <Button variant="outline" onClick={() => start("library")}>
                        {gt("Back")}
                      </Button>
                      <Button
                        onClick={() => {
                          download(bundle);
                          setPanel(null);
                        }}
                      >
                        {gt("Download JSON")}
                      </Button>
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
