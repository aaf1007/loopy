import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import { Problem } from "../src/problem.ts";
import { readBrief } from "../src/brief.ts";

const file = (name: string, body: string) => new File([body], name);

NodeTest.test("reads supported text, strips UTF-8 BOM, and preserves content", async () => {
  const brief = await readBrief(file("Notes.MD", "\uFEFF  keep this\n"));
  NodeAssert.deepEqual(brief, { name: "Notes.MD", text: "  keep this\n" });
});

NodeTest.test("rejects unsupported names and path-like names", async () => {
  for (const name of [
    "brief.pdf",
    "../brief.txt",
    "folder\\brief.txt",
    "bad\u0001.txt",
    "bad\n.txt",
  ]) {
    await NodeAssert.rejects(readBrief(file(name, "text")), Problem);
  }
});

NodeTest.test("rejects empty, control, malformed UTF-8, and overlong text", async () => {
  for (const body of [" \n", "a\u0000b", "x".repeat(12_001)]) {
    await NodeAssert.rejects(readBrief(file("brief.txt", body)), Problem);
  }
  const malformed = new File([new Uint8Array([0xc3, 0x28])], "brief.txt");
  await NodeAssert.rejects(readBrief(malformed), /valid UTF-8/);
});

NodeTest.test("rejects an oversized file before reading its bytes", async () => {
  class LargeFile extends File {
    reads = 0;
    override async arrayBuffer(): Promise<ArrayBuffer> {
      this.reads++;
      throw new Error("should not read");
    }
  }
  const large = new LargeFile(["x".repeat(48_004)], "brief.txt");
  await NodeAssert.rejects(readBrief(large), /12,000/);
  NodeAssert.equal(large.reads, 0);
});
