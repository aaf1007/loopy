import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import manifest from "../../package.json" with { type: "json" };
import { Offline, Problem, SignInRequired } from "../problem.ts";
import { mcpAddress, verifyHost, type Grant } from "./auth.ts";
import {
  Page,
  Pending,
  Project,
  Provider,
  Row,
  type Answers,
  type Target,
  type Task,
} from "./thread.ts";

const Projects = z.object({ projects: z.array(Project), nextCursor: z.number().nullable() });
const Providers = z.object({ providers: z.array(Provider) });
const Threads = z.object({ threads: z.array(Row), nextCursor: z.number().nullable() });
const Launched = z.object({
  threadId: z.string().min(1),
  projectId: z.string(),
  runId: z.string().nullish(),
});
const Sent = z.object({ threadId: z.string(), runId: z.string() });
const Failure = z.object({ code: z.string(), message: z.string().max(1500) });

export class Refused extends Problem {}

function toolError(text: string): Refused {
  const fallback = new Refused("T3 couldn’t complete that request. Check the thread in T3.");
  try {
    const result = Failure.safeParse(JSON.parse(text));
    if (!result.success) return fallback;
    if (result.data.code === "thread_not_found")
      return new Refused("This thread is no longer available in T3.");
    return new Refused(result.data.message);
  } catch {
    return fallback;
  }
}

function transportError(error: unknown): Problem {
  if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403)) {
    return new SignInRequired();
  }
  return error instanceof Problem ? error : new Offline();
}

export async function openT3(grant: Grant) {
  if (grant.expiresAt <= Date.now()) throw new SignInRequired();
  const host = await verifyHost(grant);
  const endpoint = mcpAddress(grant.endpoint);
  const client = new Client({ name: manifest.name, version: manifest.version });
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: "Bearer " + grant.token }, redirect: "error" },
    fetch: (url, init) => {
      if (new URL(url).href !== endpoint.href)
        throw new Problem("T3 requested an unexpected redirect.");
      return fetch(url, { ...init, redirect: "error" });
    },
  });
  try {
    await client.connect(transport, { timeout: 12_000 });
  } catch (error) {
    await client.close().catch(() => {});
    throw transportError(error);
  }

  async function call<T>(
    name: string,
    args: Record<string, unknown>,
    schema: z.ZodType<T>,
    timeout = 20_000,
  ): Promise<T> {
    const result = await client
      .callTool({ name, arguments: args }, undefined, { timeout })
      .catch((error) => {
        throw transportError(error);
      });
    const text =
      z.array(z.object({ text: z.string().optional() })).safeParse(result.content).data?.[0]
        ?.text ?? "";
    if (result.isError) throw toolError(text);
    let body: unknown = result.structuredContent;
    if (body === undefined) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success)
      throw new Problem(
        "This version of T3 returned an unexpected response. Check the thread in T3.",
      );
    return parsed.data;
  }

  function writable() {
    if (!grant.canWrite)
      throw new Refused(
        "This connection is read-only. Reconnect with supervised access to send messages.",
      );
  }

  async function read(
    target: Target,
    options: {
      beforePosition?: number;
      afterPosition?: number;
      limit?: number;
      itemId?: string;
      textOffset?: number;
      maxCharsPerItem?: number;
    } = {},
  ) {
    const page = await call(
      "t3_thread_read",
      {
        threadId: target.threadId,
        view: "messages",
        limit: 40,
        maxCharsPerItem: 20000,
        runLimit: 1,
        ...options,
      },
      Page,
    );
    if (page.thread.threadId !== target.threadId || page.thread.projectId !== target.projectId) {
      throw new Refused("The thread’s project changed. Link it again from its new project.");
    }
    return page;
  }

  async function canPost(target: Target) {
    writable();
    const { thread } = await read(target, { limit: 1, maxCharsPerItem: 100 });
    if (thread.readOnly || thread.archived) throw new Refused("Open this read-only thread in T3.");
    return thread;
  }

  return {
    host,
    canWrite: grant.canWrite,
    grantId: grant.id,
    close: () => client.close(),
    async catalog() {
      const projects: Project[] = [];
      let cursor = 0;
      while (true) {
        const page = await call("t3_project_list", { cursor, limit: 100 }, Projects);
        projects.push(
          ...page.projects.filter((project) => !project.archivedAt && !project.deletedAt),
        );
        if (page.nextCursor === null || page.nextCursor <= cursor) break;
        cursor = page.nextCursor;
      }
      const { providers } = await call("orchestrator_capabilities", {}, Providers);
      return {
        projects,
        providers: providers.filter(
          (provider) => provider.canRunChildTask && provider.models.length,
        ),
      };
    },
    async list(projectId: string, cursor = 0, title = "") {
      const rows = await call(
        "t3_thread_list",
        {
          projectId,
          cursor,
          limit: 40,
          ...(title.trim() ? { titleContains: title.trim() } : {}),
        },
        Threads,
      );
      return { ...rows, threads: rows.threads.filter((row) => row.projectId === projectId) };
    },
    async recover(projectId: string, clientRequestId: string) {
      const result = await call("t3_thread_list", { projectId, clientRequestId }, Threads);
      const [row] = result.threads;
      return result.threads.length === 1 && row?.projectId === projectId ? row : undefined;
    },
    async launch(task: Task, clientRequestId: string) {
      writable();
      const workspaceStrategy =
        task.workspace === "root"
          ? { type: "root" }
          : { type: "worktree", ...(task.baseRef ? { baseRef: task.baseRef } : {}) };
      const result = await call(
        "t3_thread_launch",
        {
          projectId: task.projectId,
          title: task.title,
          message: task.message,
          runtimeMode: "approval-required",
          ...(task.model ? { modelSelection: task.model } : {}),
          workspaceStrategy,
          clientRequestId,
        },
        Launched,
        120_000,
      );
      if (result.projectId !== task.projectId)
        throw new Problem("T3 returned a different project. Open T3 to check this task.");
      return result;
    },
    read,
    async send(target: Target, message: string, clientRequestId: string) {
      const thread = await canPost(target);
      if (thread.pendingRequestCount)
        throw new Refused("Resolve the pending request before following up.");
      return call("t3_thread_send", { threadId: target.threadId, message, clientRequestId }, Sent);
    },
    async interrupt(target: Target, runId: string) {
      const thread = await canPost(target);
      if (thread.activeRunId !== runId)
        throw new Refused("That run already ended. Refresh to see the latest activity.");
      await call("t3_thread_interrupt", { threadId: target.threadId, runId }, z.unknown());
    },
    async question(target: Target, requestId: string) {
      return call(
        "t3_pending_request",
        { action: "read", threadId: target.threadId, requestId },
        Pending,
      );
    },
    async answer(target: Target, requestId: string, answers: Answers) {
      const thread = await canPost(target);
      if (!thread.pendingQuestionRequestIds?.includes(requestId)) {
        throw new Refused("This question has already been answered or closed in T3.");
      }
      await call(
        "t3_pending_request",
        { action: "respond", threadId: target.threadId, requestId, answers },
        z.unknown(),
      );
    },
    async wait(target: Target, runId: string, timeoutMs = 10_000) {
      return call(
        "t3_thread_wait",
        { threadId: target.threadId, runId, timeoutMs },
        z.object({ timedOut: z.boolean(), status: z.string() }),
        timeoutMs + 8000,
      );
    },
  };
}
export type T3 = Awaited<ReturnType<typeof openT3>>;
