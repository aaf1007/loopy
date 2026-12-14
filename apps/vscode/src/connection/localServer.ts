import * as Schema from "effect/Schema";

/**
 * The fields of the server's runtime record (`apps/server/src/serverRuntimeState.ts`) this
 * extension trusts. The record is only a hint: `devUrl`, `host` and anything else in it are
 * ignored, and the server's identity is checked over HTTP before any credential is sent.
 */
const RuntimeRecord = Schema.Struct({
  version: Schema.Literal(1),
  pid: Schema.Int,
  port: Schema.Int,
  origin: Schema.String,
});
const decodeRuntimeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(RuntimeRecord));

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface LocalServerHost {
  /** The user's home directory. Never a path a workspace can choose. */
  readonly homeDir: string;
  /** Undefined when the file does not exist. */
  readonly readFile: (path: string) => Promise<string | undefined>;
  readonly isProcessAlive: (pid: number) => boolean;
}

export type LocalServerDiscovery =
  | { readonly _tag: "Found"; readonly httpBaseUrl: string }
  | { readonly _tag: "NotRunning" }
  | { readonly _tag: "Rejected"; readonly reason: "malformed-record" | "not-loopback" };

// Node accepts forward slashes on Windows too.
export const runtimeRecordPath = (homeDir: string): string =>
  `${homeDir.replace(/[\\/]+$/, "")}/.loopy/userdata/server-runtime.json`;

/** The record's origin, normalized, only when it is plain HTTP on loopback at the recorded port. */
export function loopbackOrigin(origin: string, port: number): string | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTNAMES.has(url.hostname)) return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return null;
  if (port <= 0 || port > 65_535 || url.port !== String(port)) return null;
  return `${url.origin}/`;
}

export async function discoverLocalServer(host: LocalServerHost): Promise<LocalServerDiscovery> {
  const raw = await host.readFile(runtimeRecordPath(host.homeDir));
  if (raw === undefined || raw.trim() === "") return { _tag: "NotRunning" };
  const record = decodeRuntimeRecord(raw.trim());
  if (record._tag === "None") return { _tag: "Rejected", reason: "malformed-record" };
  // A killed server leaves its record behind, and another process may own its port by now.
  if (!host.isProcessAlive(record.value.pid)) return { _tag: "NotRunning" };
  const httpBaseUrl = loopbackOrigin(record.value.origin, record.value.port);
  if (httpBaseUrl === null) return { _tag: "Rejected", reason: "not-loopback" };
  return { _tag: "Found", httpBaseUrl };
}

/** Signal 0 only probes existence; EPERM still means alive. */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
