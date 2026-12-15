import { StudioBundle } from "@t3tools/contracts";
import { analyzeStudioGraph } from "@t3tools/shared/studio";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { m } from "~/i18n/messages";
import { studioTemplates } from "./studioTemplates";

const isBundle = Schema.is(StudioBundle);

it("offers runnable starter graphs for manual runs and chat without linked project files", () => {
  const templates = studioTemplates(m);
  expect(templates.length).toBeGreaterThan(0);
  for (const bundle of templates) {
    expect(isBundle(bundle)).toBe(true);
    for (const workflow of bundle.workflows) {
      const plan = analyzeStudioGraph(workflow.graph);
      expect(plan.issues).toEqual([]);
      expect(plan.entries.chat).toBeDefined();
      expect(plan.entries.manual).toBeDefined();
      expect(workflow.graph.nodes.some((node) => node.sourcePath)).toBe(false);
    }
  }
});
