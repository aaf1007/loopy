import {
  LEGACY_PROJECT_FILE_NAME,
  LOOPY_PROJECT_FILE_NAME,
  type EnvironmentId,
  type ProjectReadFileResult,
  type T3ProjectFile,
} from "@t3tools/contracts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";

import {
  classifyProjectFileRead,
  getProjectFileQueryAtom,
  pickProjectFileData,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

function toT3ProjectFile(data: ProjectReadFileResult | null): T3ProjectFile | null {
  if (data === null || data.exists === false || data.truncated) return null;
  return parseT3ProjectFile(data.contents);
}

export async function readT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): Promise<T3ProjectFile | null> {
  const read = async (relativePath: string) => {
    const result = await executeAtomQuery(
      appAtomRegistry,
      getProjectFileQueryAtom(environmentId, workspaceRoot, relativePath),
      { reportDefect: false, reportFailure: false },
    );
    const data = resolveProjectFileQueryData(
      environmentId,
      workspaceRoot,
      relativePath,
      result._tag === "Success" ? result.value : null,
    );
    return classifyProjectFileRead(data, result._tag !== "Success");
  };
  const loopy = await read(LOOPY_PROJECT_FILE_NAME);
  if (loopy.status === "present") return toT3ProjectFile(loopy.data);
  if (loopy.status === "failed") return null;
  const legacy = await read(LEGACY_PROJECT_FILE_NAME);
  return legacy.status === "present" ? toT3ProjectFile(legacy.data) : null;
}

/** The project file from an earlier read, or `undefined` when none has loaded yet. */
export function peekT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): T3ProjectFile | null | undefined {
  const data = pickProjectFileData((relativePath) => {
    const result = appAtomRegistry.get(
      getProjectFileQueryAtom(environmentId, workspaceRoot, relativePath),
    );
    const resolved = resolveProjectFileQueryData(
      environmentId,
      workspaceRoot,
      relativePath,
      AsyncResult.isSuccess(result) && !result.waiting ? result.value : null,
    );
    if (resolved !== null) return classifyProjectFileRead(resolved, false);
    if (result._tag === "Failure") return { status: "failed" };
    return { status: "pending" };
  });
  return data === undefined ? undefined : toT3ProjectFile(data);
}
