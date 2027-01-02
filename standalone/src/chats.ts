import type { LocalData } from "./domain.ts";

// A missing chatId is the bot's original main conversation, including 0.1 profiles.
export function activeChat(local: LocalData, botId: string) {
  return local.chats.find((item) => item.botId === botId && item.selected);
}

export function inChat(botId: string, chatId?: string) {
  return (item: { botId: string; chatId?: string }) =>
    item.botId === botId && item.chatId === chatId;
}
