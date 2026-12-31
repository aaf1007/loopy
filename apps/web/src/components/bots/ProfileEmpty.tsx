import type { LucideIcon } from "lucide-react";

export function ProfileEmpty({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-3.5 py-5.5 text-center">
      <Icon size={23} strokeWidth={1.65} className="text-(--chat-sub)" />
      <strong className="text-sm leading-snug">{title}</strong>
      <p className="messenger-note">{description}</p>
    </div>
  );
}
