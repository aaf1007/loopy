import { GithubIcon } from "lucide-react";
import jira from "./marks/jira.svg";
import figma from "./marks/figma.svg";
import calendar from "./marks/calendar.svg";
import gmail from "./marks/gmail.svg";
import slack from "./marks/slack.svg";
const marks = { calendar, gmail, slack, jira, figma };
export type AppId = keyof typeof marks | "github";
export function AppMark({ app, size = 14 }: { app: AppId; size?: number }) {
  if (app === "github") return <GithubIcon size={size} aria-hidden strokeWidth={1.65} />;
  return <img alt="" width={size} height={size} src={marks[app]} />;
}
