import { sameWeekdaySource, type weekdayChoices } from "@t3tools/client-runtime/bot-jobs";
import type { WeekdayPlan } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MiddleTruncate } from "../ui/middle-truncate";
import { MessengerSwitch } from "./MessengerSwitch";
import type { useTargetProject } from "./ProjectFields";

export const weekdayAppName = (kind: "mail" | "calendar") =>
  kind === "mail" ? "Gmail" : "Google Calendar";

export function WeekdayChoices({
  options,
  sources,
  setSources,
  projects,
  projectIds,
  setProjects,
  addProject,
  paths,
}: {
  options: ReturnType<typeof weekdayChoices>;
  sources: WeekdayPlan["sources"];
  setSources: (sources: WeekdayPlan["sources"]) => void;
  projects: ReturnType<typeof useTargetProject>["projects"];
  projectIds: WeekdayPlan["projectIds"];
  setProjects: (ids: WeekdayPlan["projectIds"]) => void;
  addProject?: () => void;
  paths?: boolean;
}) {
  const gt = useGT();
  return (
    <>
      {options.length > 0 && (
        <div className="profile-card">
          {options.map(({ ref, account }) => (
            <MessengerSwitch
              key={ref.key}
              label={weekdayAppName(ref.kind)}
              detail={account}
              checked={sources.some((s) => sameWeekdaySource(s, ref))}
              change={(enabled) => {
                const others = sources.filter((s) => s.kind !== ref.kind);
                setSources(enabled ? [...others, ref] : others);
              }}
            />
          ))}
        </div>
      )}
      {(projects.length > 0 || addProject) && (
        <div className="profile-card">
          <h3 className="px-2.5">{gt("Project activity")}</h3>
          {projects.map((p) => (
            <MessengerSwitch
              key={p.id}
              label={p.title}
              detail={
                paths || projects.some((other) => other.id !== p.id && other.title === p.title) ? (
                  <>
                    <span className="sr-only">{p.workspaceRoot}</span>
                    <MiddleTruncate value={p.workspaceRoot} className="flex" aria-hidden="true" />
                  </>
                ) : null
              }
              checked={projectIds.includes(p.id)}
              disabled={projectIds.length >= 12 && !projectIds.includes(p.id)}
              change={(enabled) =>
                setProjects(
                  enabled ? [...projectIds, p.id] : projectIds.filter((id) => id !== p.id),
                )
              }
            />
          ))}
          {!projects.length && addProject && (
            <button className="messenger-list-item" type="button" onClick={addProject}>
              {gt("Add project")}
            </button>
          )}
        </div>
      )}
    </>
  );
}
