import { z } from "zod";
import {
  Model,
  Task,
  type Project,
  type Provider,
  type Message,
  type Pending,
  type Thread,
  type Row,
} from "./t3/thread.ts";

const Id = z.string().min(1).max(2048);
export const Avatar = z.enum(["Sunny", "Bolt", "Scout", "Clover", "Pip", "Echo", "Comet", "Nova"]);
export type Avatar = z.infer<typeof Avatar>;
export const Bot = z.object({
  id: Id,
  name: z.string().trim().min(1).max(42),
  avatar: Avatar,
  instructions: z.string().max(3000),
  notes: z.string().max(6000),
  model: Id.nullable(),
  codingModel: Model.extend({ environmentId: Id }).optional(),
});
export type Bot = z.infer<typeof Bot>;
export const Proposal = Task.pick({ title: true, message: true });
export type Proposal = z.infer<typeof Proposal>;
const PrivateMessage = z.object({
  proposal: Proposal.optional(),
  id: Id,
  botId: Id,
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  createdAt: z.number(),
});
export type PrivateMessage = z.infer<typeof PrivateMessage>;
const Reference = z.object({
  id: Id,
  botId: Id,
  environmentId: Id,
  project: z.string(),
  createdAt: z.number(),
});
const PendingLaunch = Reference.extend({ grantId: Id, task: Task });
export type PendingLaunch = z.infer<typeof PendingLaunch>;
const Link = Reference.extend({ projectId: Id, threadId: Id, title: z.string() });
export type Link = z.infer<typeof Link>;
const Theme = z.enum(["dark", "light", "system"]);
export const LocalData = z.object({
  version: z.literal(1),
  bots: z.array(Bot).min(1),
  messages: z.array(PrivateMessage),
  links: z.array(Link),
  pending: z.array(PendingLaunch),
  selectedBot: Id,
  selectedLink: Id.nullable(),
  theme: Theme,
  notifications: z.boolean(),
});
export type LocalData = z.infer<typeof LocalData>;

export interface HostView {
  state: "disconnected" | "connecting" | "connected" | "offline" | "expired";
  label?: string;
  endpoint?: string;
  version?: string;
  environmentId?: string;
  canWrite?: boolean;
  error?: string;
}
export interface Feed {
  thread: Thread | null;
  openURL: string | null;
  preview: string;
  messages: Message[];
  earlier: boolean;
  question?: Pending;
  error?: string;
}
export interface Snapshot {
  local: LocalData;
  host: HostView;
  providers: Provider[];
  projects: Project[];
  feeds: Record<string, Feed>;
  replies: Record<string, string>;
  sending: string[];
  notice?: string;
}
export type Update = Snapshot | { botId: string; reply: string };

const BotId = { botId: Id };
const LinkId = { linkId: Id };
const IdForLaunch = { requestId: Id };
const Action = <const T extends string, F extends z.ZodRawShape>(type: T, fields: F) =>
  z.object({ type: z.literal(type), ...fields });

export const Command = z.discriminatedUnion("type", [
  Action("connect", { endpoint: z.string().max(2048) }),
  Action("cancelConnect", {}),
  Action("disconnect", {}),
  Action("retry", {}),
  Action("catalog", {}),
  Action("choose", { ...BotId, linkId: Id.nullable() }),
  Action("saveBot", { bot: Bot }),
  Action("deleteBot", BotId),
  Action("clear", BotId),
  Action("settings", { theme: Theme, notifications: z.boolean() }),
  Action("message", {
    ...BotId,
    intent: z.enum(["chat", "draft"]),
    text: z.string().trim().min(1).max(32000),
  }),
  Action("cancelReply", BotId),
  Action("launch", { ...BotId, environmentId: Id, task: Task }),
  Action("recover", IdForLaunch),
  Action("forgetPending", IdForLaunch),
  Action("attach", { ...BotId, environmentId: Id, projectId: Id, threadId: Id }),
  Action("refresh", LinkId),
  Action("earlier", LinkId),
  Action("moreText", { ...LinkId, itemId: Id }),
  Action("send", { ...LinkId, message: z.string().trim().min(1).max(120000), requestId: z.uuid() }),
  Action("interrupt", { ...LinkId, runId: Id }),
  Action("answer", {
    ...LinkId,
    requestId: Id,
    answers: z.record(Id, z.union([z.string().max(8000), z.array(z.string().max(8000)).max(100)])),
  }),
  Action("open", LinkId),
  Action("unlink", LinkId),
  Action("dismissNotice", {}),
]);
export type Command = z.infer<typeof Command>;
export const Browse = z.object({
  environmentId: Id,
  projectId: Id,
  title: z.string().max(200),
  cursor: z.number().int().nonnegative(),
});
export type Browse = z.infer<typeof Browse>;
export type BrowseResult = { threads: Row[]; nextCursor: number | null };
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };
export interface Desktop {
  snapshot(): Promise<Snapshot>;
  listen(listener: (update: Update) => void): () => void;
  run(command: Command): Promise<Result<void>>;
  browse(input: Browse): Promise<Result<BrowseResult>>;
  models(): Promise<Result<string[]>>;
  localT3(): Promise<Result<string>>;
}
