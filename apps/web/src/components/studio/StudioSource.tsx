import {
  isStudioSourcePath,
  type EnvironmentId,
  type ProjectReadFileResult,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  BoxIcon,
  ChevronRightIcon,
  FileTextIcon,
  LinkIcon,
  RefreshCwIcon,
  UnlinkIcon,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { clearSearchOnEscape } from "~/lib/escapeKey";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { projectEnvironment } from "~/state/projects";
import { useProjectPathSearch } from "~/state/queries";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { kinds } from "./StudioNode";
import { sourceName, type Edit, type Step } from "./studio.logic";

const StudioSourceFile = lazy(() => import("./StudioSourceFile"));

export type StudioSourceTarget = {
  environmentId: EnvironmentId;
  cwd: string;
  destination: string;
  live: boolean;
  supported: boolean;
};

type Props = {
  target: StudioSourceTarget;
  step: Step;
  send: (edit: Edit) => void;
  readOnly: boolean;
};

export function StudioSource({ target, step, send, readOnly }: Props) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, cwd, live, supported } = target;
  const { canReadFiles } = useFilesystemReadAccess(environmentId, m);
  const read = useAtomCommand(projectEnvironment.readFileForEdit, { reportFailure: false });
  const [picking, setPicking] = useState(false);
  const [file, setFile] = useState<{
    path: string;
    load: Promise<ProjectReadFileResult | null>;
  } | null>(null);
  const available = live && canReadFiles;
  const linked = step.sourcePath;
  function open(path: string) {
    if (!available || !isStudioSourcePath(step.kind, path)) return;
    const load = read({ environmentId, input: { cwd, relativePath: path, forEdit: true } }).then(
      (result) => (result._tag === "Success" ? result.value : null),
    );
    setFile({ path, load });
  }
  function change(path: string | null) {
    const name =
      path && (!step.name.trim() || step.name === m(kinds[step.kind].label))
        ? sourceName(path)
        : step.name;
    send({ type: "source", id: step.id, path, name });
    setPicking(false);
    setFile(null);
  }
  if (!linked && (readOnly || !supported)) return null;
  return (
    <>
      {linked ? (
        <div className="grid min-w-0 gap-2 rounded-lg border p-2.5">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <LinkIcon className="size-3.5" />
            {gt("Linked file")}
          </span>
          <span className="font-mono text-xs wrap-anywhere">{linked}</span>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" disabled={!available} onClick={() => open(linked)}>
              {gt("Open file")}
            </Button>
            {!readOnly && (
              <Button variant="ghost" size="sm" onClick={() => change(null)}>
                <UnlinkIcon />
                {gt("Unlink")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <Button size="sm" variant="outline" disabled={!available} onClick={() => setPicking(true)}>
          <LinkIcon />
          {step.kind === "skill" ? gt("Browse project skills") : gt("Browse instruction files")}
        </Button>
      )}
      {picking && !file && (
        <SourcePicker target={target} step={step} open={open} close={() => setPicking(false)} />
      )}
      {file && (
        <Suspense
          fallback={
            <Dialog open onOpenChange={() => setFile(null)}>
              <DialogPopup>
                <DialogHeader>
                  <DialogTitle>{gt("Loading…")}</DialogTitle>
                </DialogHeader>
              </DialogPopup>
            </Dialog>
          }
        >
          <StudioSourceFile
            target={target}
            path={file.path}
            load={file.load}
            close={() => setFile(null)}
            retry={() => open(file.path)}
            canRead={canReadFiles}
            readOnly={readOnly}
            link={linked ? null : () => change(file.path)}
          />
        </Suspense>
      )}
    </>
  );
}

function SourcePicker({
  target,
  step,
  open,
  close,
}: Pick<Props, "target" | "step"> & {
  open: (path: string) => void;
  close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [filter, setFilter] = useState("");
  const skill = step.kind === "skill";
  const search = { environmentId: target.environmentId, cwd: target.cwd, kind: "file" as const };
  const query = filter.trim();
  const primary = useProjectPathSearch(
    { ...search, query: query || (skill ? "SKILL.md" : "AGENTS.md") },
    200,
    undefined,
    m,
  );
  const claude = useProjectPathSearch(
    { ...search, query: !skill && !query ? "CLAUDE.md" : null },
    200,
    undefined,
    m,
  );
  const instructions = useProjectPathSearch(
    { ...search, query: !skill && !query ? "instructions.md" : null },
    200,
    undefined,
    m,
  );
  const results = skill || query ? [primary] : [primary, claude, instructions];
  const pending = results.some((r) => r.isPending);
  const error = results.find((r) => r.error)?.error;
  const paths = Array.from(new Set(results.flatMap((r) => r.entries.map((entry) => entry.path))))
    .filter(
      (path) =>
        isStudioSourcePath(step.kind, path) &&
        (skill || query || /(^|\/)(AGENTS|CLAUDE|[^/]*instructions)\.md$/i.test(path)),
    )
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const Icon = skill ? BoxIcon : FileTextIcon;
  return (
    <Dialog open onOpenChange={close}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{skill ? gt("Project skills") : gt("Instruction files")}</DialogTitle>
          <span className="truncate text-xs text-muted-foreground">{target.destination}</span>
          <div className="flex items-center gap-2">
            <Input
              type="text"
              role="searchbox"
              enterKeyHint="search"
              placeholder={gt("Search by file or folder")}
              aria-label={gt("Search by file or folder")}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => clearSearchOnEscape(event, filter, () => setFilter(""))}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={gt("Refresh")}
              onClick={() => results.forEach((r) => r.refresh())}
            >
              <RefreshCwIcon />
            </Button>
          </div>
        </DialogHeader>
        <div className="max-h-[55dvh] min-h-0 overflow-y-auto px-3 pb-4">
          {error && (
            <p role="alert" className="p-3 text-sm text-destructive">
              {error}
            </p>
          )}
          {pending ? (
            <p className="p-3 text-sm text-muted-foreground">{gt("Loading…")}</p>
          ) : (
            paths.map((path) => (
              <button
                key={path}
                type="button"
                disabled={!target.live}
                onClick={() => open(path)}
                className="flex w-full items-center gap-3 rounded-lg p-3 text-left hover:bg-accent"
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{sourceName(path)}</span>
                  <span className="mt-0.5 block font-mono text-xs wrap-anywhere text-muted-foreground">
                    {path}
                  </span>
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))
          )}
          {!pending && !error && !paths.length && (
            <p className="p-3 text-sm text-muted-foreground">
              {skill
                ? gt("No matching SKILL.md files in this project.")
                : gt("No matches. Search for another Markdown file.")}
            </p>
          )}
          {results.some((r) => r.truncated) && (
            <p className="p-3 text-xs text-muted-foreground">
              {gt("More files available. Narrow your search.")}
            </p>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
