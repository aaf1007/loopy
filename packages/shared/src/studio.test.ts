import { expect, it } from "vite-plus/test";
import type { StudioGraph, StudioStep } from "@t3tools/contracts";
import { analyzeStudioGraph, matchesStudioRule } from "./studio.ts";

function node(kind: StudioStep["kind"], id: string, settings?: StudioStep["settings"]): StudioStep {
  return {
    kind,
    id,
    name: id,
    text: "Review",
    detail: "",
    first: "",
    second: "",
    position: { x: 0, y: 0 },
    ...(settings ? { settings } : {}),
  };
}
function connect(from: string, to: string, port: StudioGraph["links"][number]["port"] = "next") {
  return { from, to, port };
}

it("separates event hooks from explicit starts, decisions and reusable guidance", () => {
  const manual = node("trigger", "manual", { kind: "trigger", on: "manual" });
  const chat = node("trigger", "chat", { kind: "trigger", on: "chat" });
  const plan = node("agent", "plan");
  const guide = node("instructions", "guide");
  const decision = node("approval", "review");
  const ship = node("process", "ship", { kind: "process", workflowId: "other" });
  const review = node("hook", "onReview", { kind: "hook", on: "answered", action: "note" });
  const result = analyzeStudioGraph({
    nodes: [manual, chat, plan, guide, decision, ship, review],
    links: [
      connect("manual", "plan"),
      connect("chat", "plan"),
      connect("guide", "plan", "guidance"),
      connect("guide", "ship", "guidance"),
      connect("plan", "review"),
      connect("review", "plan", "second"),
      connect("review", "ship", "first"),
    ],
  });
  expect(result.issues).toEqual([]);
  expect(result.entries).toEqual({ manual, chat });
  expect(result.guidance.get("plan")).toEqual([guide]);
  expect(result.guidance.get("ship")).toEqual([guide]);
  expect(result.hooks.get("answered")).toEqual([review]);
  expect(result.routes.get("review")).toEqual({ first: ship, second: plan });
});

it("rejects an automatic cycle even with another route to a review", () => {
  const graph = {
    nodes: [
      node("trigger", "start"),
      node("agent", "code"),
      node("condition", "retry"),
      node("approval", "gate"),
      node("stop", "end"),
    ],
    links: [
      connect("start", "code"),
      connect("code", "retry"),
      connect("retry", "code", "first"),
      connect("retry", "gate", "second"),
      connect("gate", "end", "first"),
      connect("gate", "code", "second"),
    ],
  };
  expect(analyzeStudioGraph(graph).issues.map((issue) => issue.code)).toEqual(["loop"]);
});
it("requires a meaningful start, both decision paths, and distinct labels", () => {
  const check = { ...node("approval", "gate"), second: " Approve " };
  const review = analyzeStudioGraph({ nodes: [check, node("stop", "end")], links: [] });
  expect(review.issues.map((i) => i.code)).toEqual(["labels", "branch", "entry"]);
  expect(analyzeStudioGraph({ nodes: [], links: [] }).issues).toEqual([{ code: "empty" }]);
});
it("compares literal strings and never interprets expressions as code", () => {
  const values = {
    request: " Please Review ",
    result: "FAIL.*",
    feedback: "  ",
    decision: "Revise",
  };
  expect(
    matchesStudioRule({ field: "request", operator: "startsWith", value: "please" }, values),
  ).toBe(true);
  expect(
    matchesStudioRule({ field: "request", operator: "equals", value: "PLEASE REVIEW" }, values),
  ).toBe(true);
  expect(matchesStudioRule({ field: "request", operator: "contains", value: ".*" }, values)).toBe(
    false,
  );
  expect(matchesStudioRule({ field: "result", operator: "excludes", value: "Fail" }, values)).toBe(
    false,
  );
  expect(matchesStudioRule({ field: "feedback", operator: "empty", value: "" }, values)).toBe(true);
  expect(matchesStudioRule({ field: "decision", operator: "present", value: "" }, values)).toBe(
    true,
  );
});
