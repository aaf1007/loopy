import { z } from "zod";

export const Engine = z.enum(["codex", "claude"]);
export type Engine = z.infer<typeof Engine>;
export const engineNames = { codex: "ChatGPT", claude: "Claude Code" };

const model = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/);
export const Subscription = z.object({
  engine: Engine,
  model: model.nullable(),
  shareNotes: z.boolean(),
});
export type Subscription = z.infer<typeof Subscription>;

export interface Account {
  engine: Engine;
  state: "signedIn" | "missing" | "signedOut" | "other" | "unknown";
  models: { id: string; name: string }[];
}

export function statusText({ engine, state }: Account) {
  const app = engine === "codex" ? "Codex" : "Claude Code";
  switch (state) {
    case "signedIn":
      return engine === "codex" ? "Signed in through Codex" : "Signed in with Claude";
    case "missing":
      return "Install " + app + " on this Mac, then check again.";
    case "other":
      return "This sign-in uses another billing method. Choose a subscription in " + app + ".";
    case "signedOut":
      return engine === "codex"
        ? "Run codex login in Terminal and sign in with ChatGPT."
        : "Run claude auth login in Terminal and sign in with Claude.";
    case "unknown":
      return "Couldn’t check " + app + ". Update it and check again.";
  }
}
