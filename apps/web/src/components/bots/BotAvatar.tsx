import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import { BOT_OTTERS, type BotAvatar as Avatar, type EnvironmentId } from "@t3tools/contracts";
import { PixelMascot } from "./PixelMascot";
import { useBots } from "./useBots";

export function BotAvatar({
  avatar,
  size = 20,
  label,
}: {
  avatar: Avatar;
  size?: number;
  label?: string;
}) {
  const mascot = BOT_OTTERS.find((name) => name === avatar);
  if (mascot) return <PixelMascot avatar={mascot} label={label} size={size} />;
  return (
    <img
      alt={label ?? ""}
      className="inline-block shrink-0 rounded-full object-cover"
      width={size}
      height={size}
      src={avatar}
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
  return bot ? <BotAvatar avatar={bot.avatar} label={bot.name} size={size} /> : null;
}
