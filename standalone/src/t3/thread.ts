import { z } from "zod";

const Id = z.string().min(1);
export const Model = z.object({ instanceId: Id, model: Id });
export type Model = z.infer<typeof Model>;
export const Project = z.object({
  id: Id,
  title: z.string(),
  workspaceRoot: z.string(),
  archivedAt: z.string().nullish(),
  deletedAt: z.string().nullish(),
  defaultModelSelection: Model.nullish(),
});
export type Project = z.infer<typeof Project>;
export const Provider = z.object({
  providerInstanceId: Id,
  displayName: z.string(),
  canRunChildTask: z.boolean(),
  models: z.array(z.object({ id: Id, label: z.string().optional() })),
});
export type Provider = z.infer<typeof Provider>;
export const Row = z.object({
  threadId: Id,
  projectId: Id,
  title: z.string(),
  link: z.string().optional(),
  status: Id,
  providerInstanceId: z.string(),
  model: z.string(),
  runtimeMode: z.string(),
  readOnly: z.boolean().optional(),
  updatedAt: z.string(),
  latestRunId: Id.nullish(),
});
export type Row = z.infer<typeof Row>;
export const Thread = Row.extend({
  activeRunId: Id.nullable(),
  pendingRequestCount: z.number(),
  pendingQuestionRequestIds: z.array(Id).optional(),
  archived: z.boolean(),
  branch: z.string().nullish(),
  worktreePath: z.string().nullish(),
  itemCount: z.number(),
  runCount: z.number(),
});
export type Thread = z.infer<typeof Thread>;
export const Message = z.object({
  position: z.number(),
  itemId: Id,
  runId: Id.nullable(),
  type: z.string(),
  text: z.string().nullable(),
  status: Id,
  textTruncated: z.boolean(),
  nextTextOffset: z.number().nullish(),
  updatedAt: z.string(),
});
export type Message = z.infer<typeof Message>;
export const Page = z.object({
  thread: Thread,
  items: z.array(Message),
  earlierPosition: z.number().nullish(),
  nextPosition: z.number().nullish(),
  hasMore: z.boolean(),
});
export type Page = z.infer<typeof Page>;
export const Pending = z.object({
  requestId: Id,
  questions: z.array(
    z.object({
      id: Id,
      question: z.string(),
      header: z.string(),
      options: z.array(
        z.object({ label: z.string(), description: z.string(), value: z.string().optional() }),
      ),
      multiSelect: z.boolean().optional(),
      minSelections: z.number().optional(),
      maxSelections: z.number().optional(),
      allowCustomAnswer: z.boolean().optional(),
      required: z.boolean().optional(),
      initialAnswer: z.string().optional(),
    }),
  ),
});
export type Pending = z.infer<typeof Pending>;
export const Task = z.object({
  projectId: Id,
  title: z.string().trim().min(1).max(180),
  message: z.string().trim().min(1).max(120000),
  workspace: z.enum(["worktree", "root"]),
  baseRef: z.string().trim().min(1).max(300).optional(),
  model: Model.optional(),
});
export type Task = z.infer<typeof Task>;
export type Target = Pick<Row, "threadId" | "projectId">;
export type Answers = Record<string, string | string[]>;

export function threadURL(environmentId: string, threadId: string, link?: string): string | null {
  if (!link) return null;
  const url = URL.parse(link);
  if (
    !url ||
    url.origin !== "https://app.t3.codes" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  const parts = url.pathname.split("/");
  if (parts.length !== 4 || parts[1] !== "threads") return null;
  try {
    return decodeURIComponent(parts[2]!) === environmentId &&
      decodeURIComponent(parts[3]!) === threadId
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function isWorking(status: string): boolean {
  return ["preparing", "queued", "starting", "running", "waiting"].includes(status);
}

export function threadState(
  thread: Pick<Thread, "status" | "pendingRequestCount" | "pendingQuestionRequestIds">,
): string {
  if (thread.pendingQuestionRequestIds?.length) return "Question";
  if (thread.pendingRequestCount) return "Needs approval";
  switch (thread.status) {
    case "running":
      return "Working";
    case "completed":
      return "Done";
    case "cancelled":
    case "interrupted":
      return "Stopped";
    case "rolled_back":
      return "Rolled back";
    case "idle":
      return "Ready";
    default:
      return thread.status.charAt(0).toUpperCase() + thread.status.slice(1);
  }
}

export function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  const byPosition = new Map(current.map((item) => [item.position, item]));
  for (const item of incoming) byPosition.set(item.position, item);
  return [...byPosition.values()].sort((a, b) => a.position - b.position);
}
