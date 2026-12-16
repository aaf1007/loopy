import { BOT_OTTERS, type BotAvatar as Avatar, type EnvironmentId } from "@t3tools/contracts";
import otters from "@t3tools/shared/assets/bot-otters.png";
import pair from "@t3tools/shared/assets/bot-pair.png";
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
  const index = BOT_OTTERS.findIndex((name) => name === avatar);
  const isPair = index >= 4;
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={!label}
      className="inline-block shrink-0 rounded-full bg-cover bg-center bg-no-repeat"
      style={{
        width: size,
        height: size,
        ...(index >= 0
          ? {
              backgroundImage: "url(" + (isPair ? pair : otters) + ")",
              backgroundSize: isPair ? "200% 100%" : "200% 200%",
              backgroundPosition:
                (index % 2 ? "100%" : "0%") + (index === 2 || index === 3 ? " 100%" : " 0%"),
            }
          : { backgroundImage: "url(" + avatar + ")" }),
      }}
    />
  );
}

export function BotBadge({ environmentId, id }: { environmentId: EnvironmentId; id: string }) {
  const { data } = useBots(environmentId);
  const bot = data?.bots.find((item) => item.id === id);
  return bot ? <BotAvatar avatar={bot.avatar} label={bot.name} size={17} /> : null;
}
