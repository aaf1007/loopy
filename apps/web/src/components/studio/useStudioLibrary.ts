import type { ScopedProjectRef } from "@t3tools/contracts";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useStudioSession } from "./StudioSession";
import { StudioLibrary } from "./studioLibrary";

/** The project's workflow library, shared by every editor and dialog open in this window. */
export function useStudioLibrary(project: ScopedProjectRef) {
  const { environmentId, projectId } = project;
  const list = useAtomCommand(serverEnvironment.studioList, { reportFailure: false });
  const get = useAtomCommand(serverEnvironment.studioGet, { reportFailure: false });
  const write = useAtomCommand(serverEnvironment.studioWrite, { reportFailure: false });
  return useStudioSession(
    project,
    () =>
      new StudioLibrary(projectId, {
        async list(after) {
          const r = await list({
            environmentId,
            input: { projectId, ...(after ? { after } : {}) },
          });
          return r._tag === "Success" ? r.value : null;
        },
        async get(id) {
          const r = await get({ environmentId, input: { projectId, id } });
          return r._tag === "Success" ? r.value : undefined;
        },
        async write(input) {
          const r = await write({ environmentId, input });
          return r._tag === "Success" ? r.value : null;
        },
      }),
  );
}
