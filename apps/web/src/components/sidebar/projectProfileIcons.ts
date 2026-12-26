import {
  PROJECT_PROFILE_COLORS,
  PROJECT_PROFILE_ICONS,
  type ProjectProfile,
  type ProjectProfileIcon,
} from "@t3tools/client-runtime/state/project-profiles";
import { msg } from "gt-react";
import {
  BriefcaseBusinessIcon,
  HouseIcon,
  PaletteIcon,
  FlaskConicalIcon,
  CodeIcon,
  RocketIcon,
  MusicIcon,
  Gamepad2Icon,
} from "lucide-react";

export const profileIcons = {
  work: { Icon: BriefcaseBusinessIcon, label: msg("Work", { $context: "project profile icon" }) },
  home: { Icon: HouseIcon, label: msg("Home", { $context: "project profile icon" }) },
  design: { Icon: PaletteIcon, label: msg("Design", { $context: "project profile icon" }) },
  labs: { Icon: FlaskConicalIcon, label: msg("Labs", { $context: "project profile icon" }) },
  code: { Icon: CodeIcon, label: msg("Code", { $context: "project profile icon" }) },
  rocket: { Icon: RocketIcon, label: msg("Rocket", { $context: "project profile icon" }) },
  music: { Icon: MusicIcon, label: msg("Music", { $context: "project profile icon" }) },
  game: { Icon: Gamepad2Icon, label: msg("Game", { $context: "project profile icon" }) },
} satisfies Record<ProjectProfileIcon, { Icon: typeof HouseIcon; label: string }>;

export function profileIconKey(profile: Pick<ProjectProfile, "icon" | "color">) {
  return (
    profile.icon ?? PROJECT_PROFILE_ICONS[PROJECT_PROFILE_COLORS.indexOf(profile.color)] ?? "work"
  );
}
