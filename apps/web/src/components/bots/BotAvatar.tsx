import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import { botCharacter, type Appearance } from "@t3tools/client-runtime/bot-mascots";
import type { BotAvatar as Avatar, EnvironmentId } from "@t3tools/contracts";
import { PixelMascot } from "./PixelMascot";
import { useBots } from "./useBots";

export function BotAvatar({
  avatar,
  size = 20,
  label,
}: {
  avatar: Avatar | Appearance;
  size?: number;
  label?: string;
}) {
  const appearance = typeof avatar === "string" ? { avatar } : avatar;
  const mascot = botCharacter(appearance);
  if (mascot) return <PixelMascot avatar={mascot} label={label} size={size} />;
  return (
    <img
      alt={label ?? ""}
      className="inline-block shrink-0 rounded-full object-cover"
      width={size}
      height={size}
      src={appearance.avatar}
    />
  );
}

export function BotBadge({
  environmentId,
  id,
  size = 17,
}: {
  environmentId: EnvironmentId;
  id: string;
  size?: number;
}) {
  const { data } = useBots(environmentId);
  const bot = chatIdentity(data, id);
  return bot ? <BotAvatar avatar={bot} label={bot.name} size={size} /> : null;
}
