import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";

export function useSideScroll() {
  const follow = useRef(true);
  return {
    resume: () => {
      follow.current = true;
    },
    track: (node: HTMLDivElement) => {
      follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 28;
    },
    end: (end: HTMLDivElement | null) => {
      const node = end?.parentElement;
      if (node && follow.current) node.scrollTop = node.scrollHeight;
    },
  };
}

export function SideLog({
  label,
  latest,
  children,
  scroll,
}: {
  scroll: ReturnType<typeof useSideScroll>;
  label: string;
  latest: string;
  children: ReactNode;
}) {
  return (
    <div
      className="side-log"
      role="log"
      aria-label={label}
      tabIndex={0}
      onScroll={(event) => scroll.track(event.currentTarget)}
    >
      {children}
      <div key={latest} ref={(end) => scroll.end(end)} />
    </div>
  );
}

export function SideComposer({
  name,
  placeholder,
  text,
  edit,
  send,
  ready,
  maxLength,
}: {
  name: string;
  placeholder?: string;
  text: string;
  edit: (value: string) => void;
  send: () => void;
  ready: boolean;
  maxLength: number;
}) {
  const gt = useGT();
  const enabled = ready && !!text.trim();
  return (
    <div className="side-input">
      <textarea
        rows={1}
        maxLength={maxLength}
        value={text}
        placeholder={placeholder ?? gt("Message {name}…", { name })}
        aria-label={gt("Side message to {name}", { name })}
        onChange={(event) => edit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== "Enter" || event.shiftKey) return;
          event.stopPropagation();
          event.preventDefault();
          if (enabled) send();
        }}
      />
      <button type="button" disabled={!enabled} aria-label={gt("Send message")} onClick={send}>
        <ArrowUpIcon size={18} />
      </button>
    </div>
  );
}
