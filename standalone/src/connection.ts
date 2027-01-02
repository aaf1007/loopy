import type { HostView } from "./domain.ts";
import { Problem, reason, SignInRequired } from "./problem.ts";
import { authorize, revoke, type Grant } from "./t3/auth.ts";
import { openT3, type T3 } from "./t3/client.ts";

export interface Vault {
  read(): Promise<Grant | undefined>;
  save(grant: Grant): Promise<void>;
  forget(): void;
}

type Options = {
  open: (url: string) => Promise<void>;
  vault: Vault;
  update: () => void;
  ready: (client: T3) => void;
  suspend: () => void;
  notice: (message: string) => void;
};

export class Connection {
  readonly #options: Options;
  #grant?: Grant;
  #client?: T3;
  #attempt?: AbortController;
  #retry?: NodeJS.Timeout;
  #backoff = 1500;
  #closed = false;
  view: HostView = { state: "disconnected" };

  constructor(options: Options) {
    this.#options = options;
  }

  require(environmentId?: string): T3 {
    if (!this.#client) throw new Problem("Connect T3 to continue.");
    if (environmentId && environmentId !== this.#client.host.environmentId) {
      throw new Problem("This task belongs to a different T3 environment.");
    }
    return this.#client;
  }

  current(client: T3) {
    return client === this.#client;
  }

  async restore() {
    try {
      this.#grant = await this.#options.vault.read();
    } catch {
      this.view = {
        state: "expired",
        error: "Couldn’t unlock the saved sign-in. Disconnect and sign in again.",
      };
      this.#options.update();
      return;
    }
    if (this.#grant) void this.connect();
  }

  async connect(endpoint?: string) {
    if (this.#closed || this.#attempt || this.#client) return;
    const previous = this.#grant;
    if (!endpoint && !previous) throw new Problem("Enter a T3 MCP URL.");
    clearTimeout(this.#retry);
    const attempt = new AbortController();
    this.#attempt = attempt;
    this.view = endpoint
      ? { state: "connecting" }
      : {
          state: "connecting",
          endpoint: previous?.endpoint,
          environmentId: previous?.environmentId,
          label: previous?.label,
          canWrite: previous?.canWrite,
        };
    this.#options.update();
    let fresh: Grant | undefined;
    let opened: T3 | undefined;
    try {
      if (endpoint) fresh = await authorize(endpoint, this.#options.open, attempt.signal);
      const grant = fresh ?? previous!;
      if (previous && previous.environmentId !== grant.environmentId) {
        throw new Problem("This is a different T3 environment. Disconnect the previous one first.");
      }
      attempt.signal.throwIfAborted();
      opened = await openT3(grant);
      attempt.signal.throwIfAborted();
      if (fresh) await this.#options.vault.save(fresh);
      attempt.signal.throwIfAborted();
      this.#grant = grant;
      this.#client = opened;
      this.#backoff = 1500;
      this.view = {
        state: "connected",
        label: opened.host.label,
        environmentId: grant.environmentId,
        version: opened.host.serverVersion,
        endpoint: grant.endpoint,
        canWrite: grant.canWrite,
      };
      this.#options.ready(opened);
      if (previous && fresh)
        void revoke(previous).catch(() =>
          this.#options.notice("Remove the previous sign-in under Sharing & access in T3."),
        );
    } catch (error) {
      if (opened) await opened.close().catch(() => {});
      if (fresh) void revoke(fresh).catch(() => {});
      if (this.#closed) return;
      if (previous) this.lost(error);
      else
        this.view = {
          state: "disconnected",
          error: attempt.signal.aborted ? undefined : reason(error),
        };
    } finally {
      this.#attempt = undefined;
      if (!this.#closed) this.#options.update();
    }
  }

  lost(error: unknown) {
    const grant = this.#grant;
    if (this.#closed || !grant) return;
    this.#pause();
    const expired = error instanceof SignInRequired || grant.expiresAt <= Date.now();
    this.view = {
      state: expired ? "expired" : "offline",
      label: grant.label,
      environmentId: grant.environmentId,
      version: grant.serverVersion,
      endpoint: grant.endpoint,
      error: reason(error),
      canWrite: grant.canWrite,
    };
    if (!expired) {
      this.#retry = setTimeout(() => void this.connect(), this.#backoff);
      this.#backoff = Math.min(this.#backoff * 2, 60000);
    }
    this.#options.update();
  }

  cancel() {
    this.#attempt?.abort();
  }

  #pause() {
    clearTimeout(this.#retry);
    const client = this.#client;
    this.#client = undefined;
    this.#options.suspend();
    if (client) void client.close().catch(() => {});
  }

  disconnect() {
    if (this.#attempt) throw new Problem("Wait for sign-in to finish or cancel it first.");
    this.#options.vault.forget();
    this.#pause();
    const grant = this.#grant;
    this.#grant = undefined;
    this.view = { state: "disconnected" };
    if (grant)
      void revoke(grant).catch(() =>
        this.#options.notice(
          "Loopy disconnected locally. Revoke the sign-in under Sharing & access in T3.",
        ),
      );
  }

  close() {
    this.#closed = true;
    this.cancel();
    this.#pause();
  }
}
