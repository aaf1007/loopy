import type { Project } from "./t3/thread.ts";

const directive =
  /(?:^|[.!?]\s+)(?:(?:please|can you|could you|would you|i need you to|i want you to|i want to|let[’']s)\s+)*(work on|fix|implement|add|write|create|change|update|remove|debug|refactor|run|check|test|build|patch|review)\b/i;
const newThread =
  /^(?:(?:please|can you|could you|would you)\s+)*(?:(?:create|make|launch|start) (?:a )?(?:new )?|open (?:a )?new )(?:t3(?: code)? (?:thread|task)|(?:thread|task) in t3(?: code)?)\b(?: (?:for|to)\b)?(?:[.,!?](?=\s|$)|:)?\s*/i;
const code =
  /\b(bugs?|regression|code|exports?|settings screen|ui|api|build|compile|typecheck|component|feature|handler|server|app|repo(?:sitory)?|pull request|unit test|test suite|crash|failing tests?|lint)\b/i;
const toT3 = /\b(?:ask|tell|have|use) t3(?: code)? (?:to )?|\b(?:in|using|with) t3(?: code)?\b/i;

export function namedProject(text: string, projects: readonly Project[]) {
  const input = text.replace(toT3, " ");
  const matches = projects.filter((project) => {
    const name = project.title.trim();
    if (!name || project.archivedAt || project.deletedAt) return false;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`, "iu").test(input);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

function proposal(message: string, subject: string, project?: Project) {
  const title = subject
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .replace(/[?.!]+$/, "")
    .trim();
  return {
    title: title.charAt(0).toUpperCase() + title.slice(1),
    message,
    projectId: project?.id,
  };
}

export function suggestHandoff(text: string, projects: readonly Project[]) {
  const message = text.trim();
  if (
    /\b(?:don['’]?t|do not|never|just explain|explain how|grammar|spelling|proofread)\b/i.test(
      message,
    )
  ) {
    return;
  }
  const task = message.replace(newThread, "");
  if (task !== message) {
    if (/^(?:this|that|it)?[.!?]*$/i.test(task)) return;
    return proposal(task, task, namedProject(task, projects));
  }
  const request = message.replace(toT3, "").trim();
  const action = directive.exec(request);
  if (!action || !action[1]) return;
  const project = namedProject(message, projects);
  const specific = /\b(?:refactor|debug|(?:run|add) (?:the |a |an )?tests?)\b/i.test(request);
  if (
    !specific &&
    !code.test(request.slice(action.index + action[0].length)) &&
    !toT3.test(message) &&
    (!project || action[1].toLowerCase() === "work on")
  )
    return;
  return proposal(
    message,
    request.slice(action.index + action[0].length - action[1].length),
    project,
  );
}
