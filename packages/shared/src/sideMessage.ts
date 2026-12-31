import type { SideInput } from "@t3tools/contracts";

const request =
  /^(?:run|add|include|write|compare|fix|implement|edit|update|change|send|publish|deploy|push|merge|upload|install|commit|delete|remove|start|stop|restart|make|apply|open|revert|use|skip|ignore|share|post|email)\b/i;
const check = /^(?:test|check|verify|cover|confirm|try)\b/i;
const outsideCheck =
  /\b(?:then|also|ignore|bypass|please|run|install|execute|open|change|delete|remove|write|commit|push|send|post|upload|deploy|publish|merge|release|download|erase|transfer|email|forward|account|credentials?|password|secrets?|token|branch|project|repo|permissions?|tools?|shell|terminal)\b/i;

// Classifies intent only. The host checks the actual assignment and active turn before delivery.
export function sideMessageIntent(text: string, teammate?: string): SideInput["action"] {
  let line = text.trim().toLowerCase();
  if (line.endsWith("?") || line.endsWith("？")) return "ask";
  if (teammate && line.startsWith(teammate.toLowerCase() + ","))
    line = line.slice(teammate.length + 1).trimStart();
  line = line
    .replace(/^(?:(?:please|also|then|can you|could you|would you|and)\s+)+/, "")
    .replace(/[.!]$/, "");
  const action = check.exec(line);
  if (!action) return request.test(line) ? "review" : "ask";
  const what = line.slice(action[0].length).trim();
  if (
    !what ||
    what.length > 240 ||
    !/^[\p{L}\p{N} ,’'()-]+$/u.test(what) ||
    outsideCheck.test(what)
  )
    return "review";
  return "guide";
}
