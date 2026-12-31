import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export function useChatNotice(message: string | null) {
  const [receipt, setReceipt] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A newer receipt restarts the timer. Closing the chat cancels it.
  useEffect(() => {
    if (!receipt) return;
    const token = window.setTimeout(() => setReceipt(null), 3200);
    return () => window.clearTimeout(token);
  }, [receipt]);
  return {
    announce: setReceipt,
    notice:
      receipt &&
      message &&
      createPortal(
        <div aria-hidden="true" data-messenger="chat-notice">
          {message}
        </div>,
        document.body,
      ),
  };
}
