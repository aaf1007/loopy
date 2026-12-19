import { createFileRoute } from "@tanstack/react-router";

import { WorkflowsPage } from "../components/workflows/WorkflowsPage";
import { readWorkflowsSearch } from "../components/workflows/workflowsSearch.logic";

export const Route = createFileRoute("/_chat/workflows")({
  validateSearch: readWorkflowsSearch,
  component: WorkflowsPage,
});
