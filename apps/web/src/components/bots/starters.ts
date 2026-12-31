import type { BotProfile, BotStarter } from "@t3tools/contracts";

export const emptyProfile: BotProfile = {
  name: "",
  avatar: "Scout",
  modelSelection: null,
  soul: "",
  enabled: true,
  memoryMode: "ask",
  grants: [],
};

export const starters: Record<BotStarter, BotProfile> = {
  loopy: {
    ...emptyProfile,
    name: "Loopy",
    avatar: "Sunny",
    soul: "Keep an eye on my day. Ask me before sharing anything with a coding agent.",
  },
  bolt: {
    ...emptyProfile,
    name: "Bolt",
    avatar: "Bolt",
    soul: "Help me troubleshoot project bugs. Reproduce the reported behavior, prepare a private fix within the approved scope and explain what you tested.",
  },
};
