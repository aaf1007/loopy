import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { PROMPT_LINK_MAX_PROMPT_LENGTH, sanitizeLinkedPrompt } from "@t3tools/shared/promptLinks";
import { useGT } from "gt-react-native";
import { type ColorValue, Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { copyPromptLink } from "../prompt-links/prompt-link-actions";
import { CopyTextButton } from "./CopyTextButton";

export interface UserMessageEdit {
  readonly disabled: boolean;
  readonly onPress: () => void;
}

/** Copies on tap; long press offers the prompt link and editing from this message. */
export function UserMessageActions(props: {
  readonly text: string;
  readonly onCopy: (() => Promise<void>) | undefined;
  readonly tintColor: ColorValue;
  /** Set when the thread can go back to before this message. */
  readonly edit: UserMessageEdit | null;
}) {
  const gt = useGT();
  const { edit } = props;
  if (props.text.trim().length === 0) {
    // An attachment-only message has nothing to copy, so no menu to hold this action.
    return edit === null ? null : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Edit from here")}
        accessibilityState={{ disabled: edit.disabled }}
        disabled={edit.disabled}
        hitSlop={8}
        className="size-7 items-center justify-center disabled:opacity-40"
        onPress={edit.onPress}
      >
        <SymbolView name="pencil" size={14} tintColor={props.tintColor} />
      </Pressable>
    );
  }
  const button = (
    <CopyTextButton
      accessibilityLabel={gt("Copy message")}
      text={props.text}
      onCopy={props.onCopy}
      tintColor={props.tintColor}
      buttonSize={28}
      iconSize={13}
    />
  );
  const linkText = replaceComposerContextReferences(props.text, (reference) => reference.label);
  const actions = [
    ...(edit === null
      ? []
      : [
          {
            id: "edit-from-here",
            title: gt("Edit from here"),
            image: "pencil",
            attributes: { disabled: edit.disabled },
          },
        ]),
    ...(linkText.length > PROMPT_LINK_MAX_PROMPT_LENGTH ||
    sanitizeLinkedPrompt(linkText).text.length === 0
      ? []
      : [{ id: "copy-prompt-link", title: gt("Copy prompt link"), image: "link" }]),
  ];
  if (actions.length === 0) return button;
  return (
    <Menu
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy-prompt-link") void copyPromptLink(linkText);
        else if (nativeEvent.event === "edit-from-here") edit?.onPress();
      }}
      shouldOpenOnLongPress
    >
      {button}
    </Menu>
  );
}
