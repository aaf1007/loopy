import type { StudioBundle, StudioGraph, StudioStep } from "@t3tools/contracts";
import { msg } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

function step(
  kind: StudioStep["kind"],
  id: string,
  name: string,
  y: number,
  details: Partial<StudioStep> = {},
): StudioStep {
  return {
    kind,
    id,
    name,
    position: { x: 0, y },
    text: "",
    detail: "",
    first: "",
    second: "",
    ...details,
  };
}
const link = (from: string, to: string, port: StudioGraph["links"][number]["port"] = "next") => ({
  from,
  to,
  port,
});
function bundle(id: string, name: string, graph: StudioGraph): StudioBundle {
  return { format: "loopy-studio/v1", workflows: [{ id, name, graph }] };
}

export function studioTemplates(m: MessageResolver) {
  const implement = step("agent", "work", m(msg("Implement")), 540, {
    text: m(msg("Carry out the approved request and report what changed.")),
  });
  const start = step("trigger", "start", m(msg("New request")), 0);
  return [
    bundle("review", m(msg("Review first")), {
      nodes: [
        step("approval", "gate", m(msg("Review request")), 0, {
          text: m(msg("Start the work?")),
          first: m(msg("Proceed")),
          second: m(msg("Decline")),
        }),
        { ...implement, position: { x: -138, y: 192 } },
        step("stop", "stop", m(msg("Skip this request")), 192, { position: { x: 138, y: 192 } }),
      ],
      links: [link("gate", "work", "first"), link("gate", "stop", "second")],
    }),
    bundle("deliver", m(msg("Plan and deliver")), {
      nodes: [
        start,
        step("agent", "plan", m(msg("Draft a plan")), 174, {
          text: m(msg("Propose a plan and how to test it. Wait for review before making changes.")),
        }),
        step("approval", "gate", m(msg("Review the plan")), 354, {
          text: m(msg("Ready to implement?")),
          first: m(msg("Approve")),
          second: m(msg("Revise")),
        }),
        implement,
      ],
      links: [
        link("start", "plan"),
        link("plan", "gate"),
        link("gate", "work", "first"),
        link("gate", "plan", "second"),
      ],
    }),
    bundle("independent", m(msg("Independent review")), {
      nodes: [
        step("agent", "draft", m(msg("Draft a response")), 0, {
          text: m(msg("Prepare a first draft addressing the request.")),
        }),
        step("agent", "review", m(msg("Second opinion")), 174, {
          text: m(
            msg("Review the draft independently. Identify mistakes and suggest corrections."),
          ),
          settings: { kind: "agent", fresh: true },
        }),
        step("agent", "finish", m(msg("Final response")), 348, {
          text: m(msg("Use the review to improve your draft and give the final response.")),
        }),
      ],
      links: [link("draft", "review"), link("review", "finish")],
    }),
  ];
}
