import { useState } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import { Toast } from "../../components/ui/Toast";
import {
  dismissThreadUndoNotice,
  readThreadUndoNotice,
  useThreadUndoNotice,
} from "./thread-undo-notice";
import { useThreadListOverlayInsets } from "./useThreadListOverlayInsets";

export function ThreadUndoNotice(props: { readonly visible: boolean }) {
  const gt = useGT();
  const notice = useThreadUndoNotice();
  const overlayInsets = useThreadListOverlayInsets();
  // Replacing a notice must also cancel the native gesture tracking the old one.
  const [instance, setInstance] = useState({ notice, key: 0 });
  if (instance.notice !== notice) setInstance({ notice, key: instance.key + 1 });
  if (!props.visible || notice === null) return null;
  return (
    <View
      key={instance.key}
      collapsable={false}
      className="absolute z-[100]"
      style={overlayInsets}
      pointerEvents="box-none"
    >
      <Toast
        message={
          notice.action === "Settled"
            ? gt("Settled thread")
            : notice.action === "Snoozed"
              ? gt("Snoozed thread")
              : gt("Unpinned thread")
        }
        action={{
          label: gt("Undo"),
          onPress: () => {
            void notice.undo();
          },
        }}
        dismissMode="swipe"
        onDismiss={() => {
          // A newer action can replace the notice while the swipe is animating out.
          if (readThreadUndoNotice() === notice) dismissThreadUndoNotice();
        }}
      />
    </View>
  );
}
