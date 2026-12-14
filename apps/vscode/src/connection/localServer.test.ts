import { describe, expect, it } from "vite-plus/test";

import { discoverLocalServer, loopbackOrigin, runtimeRecordPath } from "./localServer.ts";

const HOME = "/home/someone";

function hostWith(record: string | undefined, alive = true) {
  const reads: Array<string> = [];
  return {
    reads,
    host: {
      homeDir: HOME,
      readFile: async (path: string) => {
        reads.push(path);
        return record;
      },
      isProcessAlive: () => alive,
    },
  };
}

const record = (fields: Record<string, unknown>) =>
  JSON.stringify({ version: 1, pid: 4242, port: 3773, origin: "http://127.0.0.1:3773", ...fields });

describe("discoverLocalServer", () => {
  it("reads only the record in the user's Loopy home", async () => {
    const { host, reads } = hostWith(undefined);
    await discoverLocalServer(host);
    expect(reads).toEqual([runtimeRecordPath(HOME)]);
    expect(runtimeRecordPath("/home/someone/")).toBe(
      "/home/someone/.loopy/userdata/server-runtime.json",
    );
  });

  it("reports no server when the record is missing or empty", async () => {
    expect(await discoverLocalServer(hostWith(undefined).host)).toEqual({ _tag: "NotRunning" });
    expect(await discoverLocalServer(hostWith("  \n").host)).toEqual({ _tag: "NotRunning" });
  });

  it("treats a record whose process is gone as stale", async () => {
    expect(await discoverLocalServer(hostWith(record({}), false).host)).toEqual({
      _tag: "NotRunning",
    });
  });

  it("rejects malformed records", async () => {
    for (const raw of ["{", JSON.stringify({ version: 2, pid: 1, port: 1, origin: "x" })]) {
      expect(await discoverLocalServer(hostWith(raw).host)).toEqual({
        _tag: "Rejected",
        reason: "malformed-record",
      });
    }
  });

  it("rejects destinations that are not plain loopback HTTP at the recorded port", async () => {
    for (const fields of [
      { origin: "http://192.168.1.20:3773" },
      { origin: "https://127.0.0.1:3773" },
      { origin: "http://127.0.0.1:9999" },
      { origin: "http://user:pw@127.0.0.1:3773" },
      { origin: "http://127.0.0.1.evil.test:3773" },
      { origin: "http://127.0.0.1:3773/api" },
    ]) {
      expect(await discoverLocalServer(hostWith(record(fields)).host)).toEqual({
        _tag: "Rejected",
        reason: "not-loopback",
      });
    }
  });

  it("ignores the dev URL and returns the loopback origin", async () => {
    const found = await discoverLocalServer(
      hostWith(record({ devUrl: "http://10.0.0.5:5173", host: "0.0.0.0" })).host,
    );
    expect(found).toEqual({ _tag: "Found", httpBaseUrl: "http://127.0.0.1:3773/" });
  });
});

describe("loopbackOrigin", () => {
  it("accepts localhost and IPv6 loopback", () => {
    expect(loopbackOrigin("http://localhost:3773", 3773)).toBe("http://localhost:3773/");
    expect(loopbackOrigin("http://[::1]:3773", 3773)).toBe("http://[::1]:3773/");
  });
});
