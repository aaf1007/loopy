import { readWorkflowPane, type WorkflowPaneState } from "./workflowPane.logic";

export const WORKFLOWS_TABS = ["library", "runs", "automations"] as const;
export type WorkflowsTab = (typeof WORKFLOWS_TABS)[number];
export type WorkflowsView = WorkflowsTab | "definitions";

export interface WorkflowsSearch {
  /**
   * The tab, or, beside an open pane, the index of the pane tab that shows. Pane links predate the
   * tabs; a run or pane already implies Runs, so the two never meet in one address.
   */
  readonly tab?: WorkflowsTab | number;
  readonly env?: string;
  readonly project?: string;
  /** Opens New workflow over the page. */
  readonly create?: true;
  readonly run?: string;
  readonly pane?: WorkflowPaneState["pane"];
  /** Show the TypeScript definition files instead: all of them, or `file` in the editor. */
  readonly definitions?: true;
  readonly file?: string;
}

const LONGEST = 200;
const text = (value: unknown) =>
  typeof value === "string" && value !== "" ? value.slice(0, LONGEST) : undefined;
const flag = (value: unknown) => value === true || value === "true";
const isTab = (value: unknown): value is WorkflowsTab =>
  WORKFLOWS_TABS.includes(value as WorkflowsTab);

export function readWorkflowsSearch(raw: Readonly<Record<string, unknown>>): WorkflowsSearch {
  const env = text(raw.env);
  const project = text(raw.project);
  const run = text(raw.run);
  const file = text(raw.file);
  const pane = readWorkflowPane(raw.pane, raw.tab);
  return {
    ...(pane.pane === undefined
      ? isTab(raw.tab) && run === undefined
        ? { tab: raw.tab }
        : {}
      : pane),
    ...(env === undefined ? {} : { env }),
    ...(project === undefined ? {} : { project }),
    ...(flag(raw.create) ? { create: true } : {}),
    ...(run === undefined ? {} : { run }),
    ...(flag(raw.definitions) ? { definitions: true } : {}),
    ...(file === undefined ? {} : { file }),
  };
}

export function workflowsView(search: WorkflowsSearch): WorkflowsView {
  if (search.definitions === true || search.file !== undefined) return "definitions";
  if (search.run !== undefined || search.pane !== undefined) return "runs";
  return typeof search.tab === "string" ? search.tab : "library";
}

export function workflowPaneState(search: WorkflowsSearch): WorkflowPaneState {
  if (search.pane === undefined) return {};
  return typeof search.tab === "number"
    ? { pane: search.pane, tab: search.tab }
    : { pane: search.pane };
}

/** The address of a tab, keeping only the server and project it is scoped to. */
export function workflowsTabSearch(search: WorkflowsSearch, tab: WorkflowsTab): WorkflowsSearch {
  return {
    ...(tab === "library" ? {} : { tab }),
    ...(search.env === undefined ? {} : { env: search.env }),
    ...(search.project === undefined ? {} : { project: search.project }),
  };
}

/**
 * Whether an old Studio address names no canvas, so it leads to the workflow library, where a
 * project is now picked. Addresses that name a project, workflow or run keep opening the editor.
 */
export function studioLeadsToLibrary(search: {
  readonly workflow?: string | undefined;
  readonly env?: string | undefined;
  readonly project?: string | undefined;
  readonly choose?: boolean | undefined;
  readonly run?: string | undefined;
}): boolean {
  return (
    search.choose === true ||
    (search.env === undefined &&
      search.project === undefined &&
      search.workflow === undefined &&
      search.run === undefined)
  );
}
