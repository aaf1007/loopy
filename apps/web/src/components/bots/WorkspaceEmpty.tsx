import type { ReactNode } from "react";

export function WorkspaceEmpty({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-3.5 py-5.5 text-center text-(--chat-sub)">
      {icon}
      <h3 className="text-sm font-bold text-(--chat-ink)">{title}</h3>
      <p className="max-w-61 wrap-anywhere text-xs leading-normal">{children}</p>
    </div>
  );
}
