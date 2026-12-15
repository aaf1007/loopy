import { createFileRoute } from "@tanstack/react-router";
import { StudioPage } from "../components/studio/StudioPage";
import type { StudioSearch } from "../components/studio/studio.logic";

export const Route = createFileRoute("/_chat/studio")({
  validateSearch: (raw: Record<string, unknown>): StudioSearch => ({
    run: typeof raw.run === "string" && raw.run ? raw.run.slice(0, 200) : undefined,
    workflow:
      raw.workflow === undefined
        ? undefined
        : typeof raw.workflow === "string" && raw.workflow
          ? raw.workflow
          : "!",
    env: typeof raw.env === "string" ? raw.env : undefined,
    project: typeof raw.project === "string" ? raw.project : undefined,
    choose: raw.choose === true || raw.choose === "true" ? true : undefined,
  }),
  component: StudioPage,
});
