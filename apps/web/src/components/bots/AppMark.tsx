import calendar from "./marks/calendar.svg";
import gmail from "./marks/gmail.svg";
import slack from "./marks/slack.svg";
const marks = { calendar, gmail, slack };
export function AppMark({ app, size = 14 }: { app: keyof typeof marks; size?: number }) {
  return <img alt="" width={size} height={size} src={marks[app]} />;
}
