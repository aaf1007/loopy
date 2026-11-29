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
    return resolveProjectFileQueryData(
      environmentId,
      workspaceRoot,
      relativePath,
      result._tag === "Success" ? result.value : null,
    );
  };
  const loopy = await read(LOOPY_PROJECT_FILE_NAME);
  return toT3ProjectFile(
    loopy !== null && loopy.exists !== false ? loopy : await read(LEGACY_PROJECT_FILE_NAME),
  );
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
    return AsyncResult.isSuccess(result)
      ? resolveProjectFileQueryData(environmentId, workspaceRoot, relativePath, result.value)
      : undefined;
  });
  return data === undefined ? undefined : toT3ProjectFile(data);
}
