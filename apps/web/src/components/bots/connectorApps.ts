import type { BotConnectorApp } from "@t3tools/contracts";

export const connectorAppNames = {
  slack: "Slack",
  github: "GitHub",
  figma: "Figma",
  jira: "Jira",
} satisfies Record<BotConnectorApp, string>;
