import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { expect, it } from "vite-plus/test";
import {
  buildSidebarProjectSnapshots,
  createSidebarProjectScopeResolver,
} from "~/sidebarProjectGrouping";
import { batchCandidates } from "./workflowBatch.logic";

it("expands grouped copies, retaining disconnected, archived and missing destinations as skipped", () => {
  const { local, remote, projects, settings, work, appKey } = projectProfileFixtures();
  const groups = buildSidebarProjectSnapshots({
    projects,
    settings,
    primaryEnvironmentId: local,
    resolveEnvironmentLabel: (id) => id,
  });
  const profile = { ...work, projectKeys: [...work.projectKeys, appKey, "missing"] };
  const rows = (connectedEnvironmentIds: (typeof local)[]) => {
    const resolve = createSidebarProjectScopeResolver({
      groups,
      projects,
      settings,
      connectedEnvironmentIds,
      canClearMissingScope: false,
    });
    return batchCandidates(
      resolve({ kind: "profile", profile }),
      groups,
      new Set(connectedEnvironmentIds),
    );
  };
  expect(
    rows([local, remote]).flatMap(({ target }) =>
      target ? [[target.environmentId, target.projectId]] : [],
    ),
  ).toEqual([
    [local, "loopy"],
    [remote, "loopy"],
    [remote, "website"],
  ]);
  expect(rows([local]).filter((item) => item.target)).toHaveLength(1);
  expect(
    rows([local])
      .filter((item) => !item.target)
      .map((item) => item.label),
  ).toEqual(expect.arrayContaining(["loopy · remote", "website · remote", "missing"]));
  expect(rows([]).every((item) => item.target === null)).toBe(true);
});
