import { LEGACY_PROJECT_FILE_NAME, LOOPY_PROJECT_FILE_NAME } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const joinProjectFilePath = (root: string, name: string, path?: Pick<Path.Path, "join">): string =>
  path ? path.join(root, name) : `${root}/${name}`;

/** Reads the project file under `root`: `loopy.json`, or the legacy `t3.json` when that is absent. */
export const readProjectFileEntry = (
  fileSystem: FileSystem.FileSystem,
  root: string,
  path?: Pick<Path.Path, "join">,
) => {
  const loopyPath = joinProjectFilePath(root, LOOPY_PROJECT_FILE_NAME, path);
  return fileSystem.readFileString(loopyPath).pipe(
    Effect.map((contents) => ({ filePath: loopyPath, contents })),
    Effect.catchTags({
      PlatformError: (error) => {
        if (error.reason._tag !== "NotFound") return Effect.fail(error);
        const legacyPath = joinProjectFilePath(root, LEGACY_PROJECT_FILE_NAME, path);
        return fileSystem
          .readFileString(legacyPath)
          .pipe(Effect.map((contents) => ({ filePath: legacyPath, contents })));
      },
    }),
  );
};

export const readProjectFileString = (
  fileSystem: FileSystem.FileSystem,
  root: string,
  path?: Pick<Path.Path, "join">,
) => readProjectFileEntry(fileSystem, root, path).pipe(Effect.map((entry) => entry.contents));
