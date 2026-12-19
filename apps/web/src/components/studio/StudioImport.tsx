import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedProjectRef, StudioBundle, StudioSummary } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { randomUUID } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { NodeIcon, kinds } from "./StudioNode";
import { StudioSettingsPreview } from "./StudioRules";
import { studioTemplates } from "./studioTemplates";

export function StudioTemplateList({
  disabled,
  pick,
}: {
  disabled: boolean;
  pick: (template: StudioBundle) => void;
}) {
  const m = useMessages();
  return studioTemplates(m).map((template) => {
    const item = template.workflows[0]!;
    return (
      <button
        key={item.id}
        type="button"
        className="flex min-w-0 items-center gap-3 rounded-lg border p-3 text-left hover:bg-accent"
        disabled={disabled}
        onClick={() => pick(template)}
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
  });
}

export function StudioBundlePreview({ bundle }: { bundle: StudioBundle }) {
  const m = useMessages();
  return (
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
                  [node.text, node.detail, node.first, node.second].filter(Boolean).join("\n")}
                {node.settings && (
                  <p className="mt-1 font-medium text-foreground">
                    <StudioSettingsPreview settings={node.settings} workflows={bundle.workflows} />
                  </p>
                )}
              </div>
            </details>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Names a template or shared file and saves it as new workflows in the project. */
export function StudioImportForm({
  project,
  bundle,
  name: initialName,
  back,
  created,
}: {
  project: ScopedProjectRef;
  bundle: StudioBundle;
  name: string;
  back: () => void;
  created: (summary: StudioSummary) => void;
}) {
  const gt = useGT();
  const { environmentId, projectId } = project;
  const write = useAtomCommand(serverEnvironment.studioImport, { reportFailure: false });
  const [name, setName] = useState(initialName);
  // The same request ID makes a retry after a lost reply return the copy already saved.
  const [requestId, setRequestId] = useState(randomUUID);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    const result = await write({
      environmentId,
      input: { projectId, bundle, requestId, name: name.trim() },
    });
    setBusy(false);
    if (result._tag === "Success") created(result.value);
    else {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt("Could not import the workflow."));
    }
  }
  return (
    <form
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <label className="grid gap-1.5 text-sm">
        {gt("Workflow name")}
        <Input
          autoFocus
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
      <p className="text-sm text-muted-foreground">
        {gt("Review the steps before saving. File links will use files in this project.")}
      </p>
      <StudioBundlePreview bundle={bundle} />
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={back}>
          {gt("Back")}
        </Button>
        <Button type="submit" disabled={busy || !name.trim()}>
          {busy ? gt("Saving…") : gt("Create workflow")}
        </Button>
      </div>
    </form>
  );
}
