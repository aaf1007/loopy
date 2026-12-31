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
      <Icon size={23} className="text-(--chat-sub)" />
      <h3 className="profile-empty-title">{title}</h3>
      <p className="messenger-note">{description}</p>
    </div>
  );
}
