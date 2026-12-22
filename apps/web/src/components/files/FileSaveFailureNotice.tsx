import { useAtomValue } from "@effect/atom-react";
import { parseDiffFromFile } from "@pierre/diffs";
import { FileDiff, Virtualizer } from "@pierre/diffs/react";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useRenderedAppearance } from "~/hooks/useTheme";
import { DIFF_SURFACE_THEME_UNSAFE_CSS, resolveDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { readWorkingFile, resolveFileSaveFailure, type FileSaveTarget } from "./fileSaveSessions";
import { optimisticFileAtom } from "./projectFilesQueryState";

interface NoticeProps {
  readonly target: FileSaveTarget;
  readonly wordWrap: boolean;
}

/** Why the Files editor stopped saving a draft, and the ways on. Nothing while saves succeed. */
export function FileSaveFailureNotice(props: NoticeProps) {
  const { environmentId, cwd, relativePath } = props.target;
  const overlay = useAtomValue(optimisticFileAtom(environmentId, cwd, relativePath));
  if (!overlay || overlay.saved || !overlay.saveFailure) return null;
  return (
    <Notice
      {...props}
      conflict={overlay.saveFailure === "conflict"}
      draft={overlay.data.contents}
    />
  );
}

function Notice({
  target,
  wordWrap,
  conflict,
  draft,
}: NoticeProps & { readonly conflict: boolean; readonly draft: string }) {
  const gt = useGT();
  const theme = useRenderedAppearance();
  const [disk, setDisk] = useState<Awaited<ReturnType<typeof readWorkingFile>>>(null);
  const [readFailed, setReadFailed] = useState(false);
  const name = target.relativePath;
  const compare = async () => {
    const latest = await readWorkingFile(target);
    setReadFailed(!latest);
    setDisk(latest);
  };
  const resolve = (choice: "reload" | "retry") => {
    setDisk(null);
    setReadFailed(false);
    resolveFileSaveFailure(target, choice, disk?.revision);
  };

  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs"
    >
      <span className="flex-1">
        {!conflict
          ? gt("Could not save file.")
          : readFailed
            ? gt("Could not read the file.")
            : gt("File changed on disk. Autosave paused.")}
      </span>
      {!conflict || readFailed ? (
        <Button size="xs" variant="ghost" onClick={() => resolve("reload")}>
          <T>Reload from disk</T>
        </Button>
      ) : null}
      {conflict ? (
        <Button size="xs" variant="outline" onClick={() => void compare()}>
          <T>Compare changes</T>
        </Button>
      ) : (
        <Button size="xs" variant="outline" onClick={() => resolve("retry")}>
          <T>Retry</T>
        </Button>
      )}
      <Dialog
        open={disk !== null}
        onOpenChange={(open) => {
          if (!open) setDisk(null);
        }}
      >
        <DialogPopup className="h-[80dvh] sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{gt("Disk vs. your draft")}</DialogTitle>
            <DialogDescription>{name}</DialogDescription>
          </DialogHeader>
          <DiffWorkerPoolProvider>
            <Virtualizer className="file-preview-virtualizer min-h-0 flex-1 overflow-auto">
              {disk ? (
                <FileDiff
                  fileDiff={parseDiffFromFile(
                    { name, contents: disk.contents },
                    { name, contents: draft },
                  )}
                  options={{
                    disableFileHeader: true,
                    diffStyle: "unified",
                    overflow: wordWrap ? "wrap" : "scroll",
                    theme: resolveDiffThemeName(theme),
                    themeType: theme,
                    preferredHighlighter: PREFERRED_HIGHLIGHTER,
                    unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
                  }}
                />
              ) : null}
            </Virtualizer>
          </DiffWorkerPoolProvider>
          <DialogFooter>
            <Button variant="outline" onClick={() => resolve("reload")}>
              <T>Reload from disk</T>
            </Button>
            <Button onClick={() => resolve("retry")}>
              <T>Keep mine</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
