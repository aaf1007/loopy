import { useNavigation, usePreventRemove } from "@react-navigation/native";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, ProjectWriteFileError } from "@t3tools/contracts";
import { isWorkspaceImagePreviewPath } from "@t3tools/shared/filePreview";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { isPdfFile } from "../../lib/filePreview";
import { formatBytes } from "../../lib/formatBytes";
import { projectEnvironment } from "../../state/projects";
import { formatEnvironmentQueryError } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { REVIEW_MONO_FONT_FAMILY } from "../review/reviewDiffRendering";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { FilePreviewLoading } from "./FilePreviewFeedback";
import {
  MOBILE_FILE_EDIT_MAX_BYTES,
  restoreLineEndings,
  toEditorText,
  undoSmartPunctuation,
} from "./fileEditText";
import { basename, isAbsolutePath, isAudioPreviewFile, isVideoPreviewFile } from "./filePath";

const isWriteError = Schema.is(ProjectWriteFileError);

const FILE_TOO_LARGE_TO_EDIT = msg("Files over {size} can't be edited on this device.", {
  size: formatBytes(MOBILE_FILE_EDIT_MAX_BYTES),
});

/** Why the file can't be edited on this device, as `msg()` text; null when it can. */
export function fileEditBlock(file: {
  readonly relativePath: string;
  readonly canWrite: boolean;
  readonly binary: boolean;
  readonly byteLength: number;
}): string | null {
  const path = file.relativePath;
  if (!file.canWrite) return msg("This environment connection is read-only.");
  if (isAbsolutePath(path)) return msg("Only files in the workspace can be edited.");
  if (
    isWorkspaceImagePreviewPath(path) ||
    isVideoPreviewFile(path) ||
    isAudioPreviewFile(path) ||
    isPdfFile({ name: path })
  ) {
    return msg("This file can only be previewed.");
  }
  if (file.binary) return msg("Only text files can be edited.");
  return file.byteLength > MOBILE_FILE_EDIT_MAX_BYTES ? FILE_TOO_LARGE_TO_EDIT : null;
}

export interface FileEditTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
}

type FileForEdit =
  | { readonly contents: string; readonly revision: string; readonly byteLength: number }
  | { readonly error: string };

export interface FileEdit {
  /** Fixed when editing starts, so a route that moves to another file never redirects a save. */
  readonly target: FileEditTarget;
  readonly opened: FileForEdit | null;
}

function useReadFileForEdit() {
  const messages = useMessages();
  const readFile = useAtomCommand(projectEnvironment.readFileForEdit, { reportFailure: false });
  return async ({ environmentId, ...file }: FileEditTarget): Promise<FileForEdit> => {
    const result = await readFile({ environmentId, input: { ...file, forEdit: true } });
    if (AsyncResult.isFailure(result)) {
      return { error: formatEnvironmentQueryError(result.cause, messages) };
    }
    const { contents, revision, byteLength } = result.value;
    // Without a revision the computer would overwrite whatever is there.
    return revision === undefined
      ? {
          error: messages(
            msg("This file is read-only on the computer, or the computer needs an update."),
          ),
        }
      : { contents, revision, byteLength };
  };
}

export function useFileEdit() {
  const messages = useMessages();
  const read = useReadFileForEdit();
  const [edit, setEdit] = useState<FileEdit | null>(null);
  return {
    edit,
    open: async (target: FileEditTarget) => {
      const opening: FileEdit = { target, opened: null };
      setEdit(opening);
      const file = await read(target);
      const opened =
        "byteLength" in file && file.byteLength > MOBILE_FILE_EDIT_MAX_BYTES
          ? { error: messages(FILE_TOO_LARGE_TO_EDIT) }
          : file;
      setEdit((current) => (current === opening ? { target, opened } : current));
    },
    close: () => setEdit(null),
  };
}

export function FileEditor(props: {
  readonly edit: FileEdit;
  readonly subtitle: string;
  readonly onClose: () => void;
  readonly onSaved: (contents: string) => void;
}) {
  const { target, opened } = props.edit;
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const barOverlap = useContentTopInset();
  const { codeSurface } = useAppearanceCodeSurface();
  const readFile = useReadFileForEdit();
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [reloaded, setReloaded] = useState<FileForEdit | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [saving, setSaving] = useState<AbortController | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const file = reloaded ?? opened;
  const base = file !== null && "contents" in file ? file : null;
  const original = base === null ? "" : toEditorText(base.contents);
  const text = typed ?? original;
  // After a save without an answer the computer may hold that text, whatever is typed since.
  const dirty = text !== original || unconfirmed !== null;

  const save = async (contents: string, expectedRevision: string): Promise<void> => {
    const { environmentId, cwd, relativePath } = target;
    const attempt = new AbortController();
    setSaving(attempt);
    const result = await writeFile(
      { environmentId, input: { cwd, relativePath, contents, expectedRevision } },
      { signal: attempt.signal },
    );
    if (attempt.signal.aborted) return;
    if (AsyncResult.isSuccess(result)) {
      props.onSaved(contents);
      return;
    }
    const error = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    if (!isWriteError(error) || error.failure !== "file_changed") {
      setUnconfirmed(contents);
      setSaving(null);
      Dialog.alert(gt("Could not save file"), formatEnvironmentQueryError(result.cause, messages));
      return;
    }
    const latest = await readFile(target);
    if (attempt.signal.aborted) return;
    if ("contents" in latest && latest.contents === unconfirmed) {
      // The change is our own earlier save, whose answer the connection dropped.
      return save(contents, latest.revision);
    }
    setSaving(null);
    const title = gt("File changed on the computer");
    const keep = { text: gt("Keep editing"), style: "cancel" as const };
    if ("error" in latest) {
      Dialog.alert(title, latest.error, [keep]);
      return;
    }
    const reload = {
      text: gt("Reload"),
      style: "destructive" as const,
      onPress: () => {
        setReloaded(latest);
        setTyped(null);
        setUnconfirmed(null);
      },
    };
    const overwrite = {
      text: gt("Overwrite", { $context: "verb, replaces the file on the computer" }),
      style: "destructive" as const,
      onPress: () => void save(contents, latest.revision),
    };
    if (latest.byteLength > MOBILE_FILE_EDIT_MAX_BYTES) {
      Dialog.alert(title, messages(FILE_TOO_LARGE_TO_EDIT), [keep, overwrite]);
      return;
    }
    Dialog.alert(
      title,
      gt(
        "It changed after you opened it. Reloading discards your edits. Overwriting replaces the computer's version.",
      ),
      [keep, reload, overwrite],
    );
  };

  const leave = (go: () => void) => {
    const discard = () => {
      saving?.abort();
      props.onClose();
      go();
    };
    if (!dirty) {
      discard();
      return;
    }
    Dialog.alert(gt("Discard changes?"), gt("Your unsaved changes will be lost."), [
      { text: gt("Keep editing"), style: "cancel" },
      { text: gt("Discard changes"), style: "destructive", onPress: discard },
    ]);
  };
  usePreventRemove(true, ({ data }) => {
    leave(() => {
      // Back returns to the viewer. Anything else goes on; a re-dispatched action skips this guard.
      if (data.action.type !== "GO_BACK" && data.action.type !== "POP") {
        navigation.dispatch(data.action);
      }
    });
  });

  const name = basename(target.relativePath);
  return (
    <View className="flex-1 bg-sheet">
      <AppBar
        title={name}
        subtitle={props.subtitle}
        hideBottomBorder
        onClose={() => leave(() => undefined)}
        closeAccessibilityLabel={gt("Close editor")}
        confirm={{
          label: gt("Save", { $context: "verb, confirm button" }),
          disabled: !dirty,
          loading: saving !== null,
          onPress: () => {
            if (base !== null) void save(restoreLineEndings(base.contents, text), base.revision);
          },
        }}
      />
      <ScreenContent>
        {file === null ? (
          <FilePreviewLoading message={gt("Loading file...")} />
        ) : "error" in file ? (
          <View className="flex-1 items-center justify-center bg-sheet px-6">
            <EmptyState title={gt("File unavailable")} detail={file.error} />
          </View>
        ) : (
          <KeyboardAvoidingView
            automaticOffset
            behavior="padding"
            className="flex-1 bg-sheet"
            style={{ paddingTop: barOverlap }}
          >
            {/* Controlled: an uncontrolled input falls back to its first text when the theme or text size changes. */}
            <AppTextInput
              className="min-h-0 flex-1 rounded-none border-0 bg-transparent px-4"
              style={{
                fontFamily: REVIEW_MONO_FONT_FAMILY,
                fontSize: codeSurface.fontSize,
                lineHeight: codeSurface.rowHeight,
                paddingBottom: Math.max(insets.bottom, 16),
              }}
              accessibilityLabel={name}
              multiline
              value={text}
              onChangeText={(next) =>
                setTyped((current) =>
                  Platform.OS === "ios" ? undoSmartPunctuation(current ?? original, next) : next,
                )
              }
              editable={saving === null}
              textAlignVertical="top"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect={false}
              spellCheck={false}
              smartInsertDelete={false}
              importantForAutofill="no"
            />
          </KeyboardAvoidingView>
        )}
      </ScreenContent>
    </View>
  );
}
