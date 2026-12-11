import type { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";

function environment(
  environmentId: string,
  environmentLabel: string,
  isEnabled: boolean,
): WorkspaceEnvironment {
  return {
    environmentId: environmentId as EnvironmentId,
    environmentLabel,
    displayUrl: "",
    isRelayManaged: false,
    isEnabled,
    connectionState: isEnabled ? "connected" : "available",
    connectionError: null,
    connectionErrorTraceId: null,
  };
}

it("offers only switched-on environments, sorted by label", () => {
  expect(
    homeListFilterEnvironments([
      environment("env-studio", "Studio", true),
      environment("env-laptop", "Laptop", false),
      environment("env-desk", "Desk", true),
    ]),
  ).toEqual([
    { environmentId: "env-desk", label: "Desk", connectionState: "connected" },
    { environmentId: "env-studio", label: "Studio", connectionState: "connected" },
  ]);
});

it("offers the selected project's Work page only while a project is selected", () => {
  const filters = {
    environments: [],
    projects: [{ key: "repo:app", label: "app" }],
    selectedEnvironmentId: null,
    selectedProjectKey: "repo:app",
    onEnvironmentChange: () => undefined,
    onProjectChange: () => undefined,
  };
  const onOpenWork = vi.fn();

  const work = buildHomeListFilterMenuItems({ ...filters, onOpenWork }).find(
    (item) => item.id === "work",
  );
  expect(work).toMatchObject({ title: "Open Work", subtitle: "app" });
  if (work && "onPress" in work) work.onPress();
  expect(onOpenWork).toHaveBeenCalledOnce();

  expect(
    buildHomeListFilterMenuItems({
      ...filters,
      selectedProjectKey: null,
      onOpenWork: undefined,
    }).map((item) => item.id),
  ).toEqual(["environment", "project"]);
});
