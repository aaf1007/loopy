import { type EnvironmentId, type ProjectId, ProjectCheck } from "@t3tools/contracts";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { useGT } from "gt-react";
import { useEnvironment } from "~/state/environments";
import { useProjects } from "~/state/entities";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../ui/select";

export function useTargetProject(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
  initialChoice: ProjectId | null = null,
) {
  const host = useEnvironment(environmentId);
  const projects = useProjects().filter(
    (p) =>
      p.environmentId === environmentId &&
      !p.archivedAt &&
      !isScratchProject(p, host?.serverConfig?.scratchWorkspaceRoot),
  );

  const [choice, setProject] = useState<ProjectId | null>(initialChoice);
  const selected = projects.find((p) => p.id === (projectId ?? choice));
  return { projects, projectId, selected, setProject, hasChoice: choice !== null };
}

export function TargetProject({
  projects,
  projectId,
  selected,
  setProject,
  messenger,
}: ReturnType<typeof useTargetProject> & { messenger?: boolean }) {
  const gt = useGT();
  const duplicates = new Set<string>();
  const names = new Set<string>();
  for (const project of projects) {
    if (names.has(project.title)) duplicates.add(project.title);
    names.add(project.title);
  }
  const label = (project: (typeof projects)[number]) =>
    duplicates.has(project.title) ? project.title + " · " + project.workspaceRoot : project.title;
  return (
    <Select
      value={selected?.id ?? ""}
      disabled={!!projectId}
      onValueChange={(id) => setProject(projects.find((p) => p.id === id)?.id ?? null)}
    >
      <SelectTrigger
        variant={messenger ? "messenger" : "default"}
        size={messenger ? "messenger" : "sm"}
        className="min-w-0 w-full"
        aria-label={gt("Target project")}
      >
        <SelectValue>{selected ? label(selected) : gt("Choose a project")}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {projects.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {label(p)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export const validCheck = Schema.is(ProjectCheck);
export function CheckFields({
  check,
  onChange,
}: {
  check: ProjectCheck | null;
  onChange: (next: ProjectCheck | null) => void;
}) {
  const gt = useGT();
  const includes = gt("Must contain");
  const excludes = gt("Must not contain");
  return (
    <>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={!!check}
          onCheckedChange={(value) =>
            onChange(value ? { path: "", expectation: "contains", text: "" } : null)
          }
        />
        {gt("Check a file")}
      </label>
      {check && (
        <div className="grid min-w-0 gap-2">
          <Input
            aria-label={gt("File path")}
            placeholder="src/cart.ts"
            value={check.path}
            maxLength={384}
            onChange={(event) => onChange({ ...check, path: event.target.value })}
          />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Select
              value={check.expectation}
              onValueChange={(value) => {
                if (value) onChange({ ...check, expectation: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt("File condition")}>
                <SelectValue>{check.expectation === "contains" ? includes : excludes}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem value="contains">{includes}</SelectItem>
                <SelectItem value="excludes">{excludes}</SelectItem>
              </SelectPopup>
            </Select>
            <Input
              className="min-w-32 flex-1"
              aria-label={gt("Exact text")}
              placeholder={gt("Exact text")}
              value={check.text}
              maxLength={240}
              onChange={(event) => onChange({ ...check, text: event.target.value })}
            />
          </div>
          <p className="text-xs">
            {gt(
              "Match a literal substring in a tracked text file. Use a path relative to the project root.",
            )}
          </p>
        </div>
      )}
    </>
  );
}
