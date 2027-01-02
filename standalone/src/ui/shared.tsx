import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import type { Command, Desktop, Result } from "../domain.ts";

declare global {
  interface Window {
    loopy: Desktop;
  }
}

export function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

export async function run(command: Command) {
  value(await window.loopy.run(command));
}

export function IconButton({
  title,
  onClick,
  children,
  disabled,
  className = "",
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-tip={title}
      aria-label={title}
      className={"icon " + className}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>("[data-focus]")?.focus();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          const rect = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            close();
        }
      }}
    >
      <header>
        <h2 id="dialog-title">{title}</h2>
        <IconButton title="Close" onClick={close}>
          <X />
        </IconButton>
      </header>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

export function previewLine(text: string) {
  return text
    .replace(/^\s*```[^\n]*\n/, "")
    .replace(/^[#*\s>-]+/, "")
    .replace(/`+/g, "");
}

export function clock(timestamp: number | string): string {
  const date = new Date(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}
