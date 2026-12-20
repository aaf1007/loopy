import type {
  ProjectProfile,
  ProjectProfileAppearance,
} from "@t3tools/client-runtime/state/project-profiles";
import { SidebarOtter, SidebarScene } from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";
import { useGT, useMessages } from "gt-react";
import { useLayoutEffect, type ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import {
  activeProfile,
  previewProfileAppearance,
  useProfileAppearance,
  useProfileOtter,
  useProfileScene,
} from "../../profileAppearance";
import { useUiStateStore } from "../../uiStateStore";
import {
  resolveSidebarStageBackdropVariant,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsSection } from "./settingsLayout";
import {
  headerNotice,
  OTTER_LABELS,
  SCENE_LABELS,
  SidebarHeaderPreview,
} from "./SidebarHeaderSettings";
import { ThemePreviewCircle } from "./ThemePreviewCircles";
import { useThemeCards } from "./useThemeCards";

export function ProfileAppearanceSettings() {
  const profile = useUiStateStore(activeProfile);
  return profile ? <ProfileAppearanceEditor key={profile.id} profile={profile} /> : null;
}

function ProfileAppearanceEditor({ profile }: { profile: ProjectProfile }) {
  const gt = useGT();
  const m = useMessages();
  const dispatch = useUiStateStore((state) => state.dispatchProjectProfile);
  const draft = useProfileAppearance();
  const saved = profile.appearance ?? {};
  const dirty = !Equal.equals(saved, draft);
  const { resolvedTheme } = useTheme();
  const cards = useThemeCards();
  const settings = useClientSettings(
    ({ sidebarOtter, sidebarScene, environmentIdentificationMode }) => ({
      sidebarOtter,
      sidebarScene,
      environmentIdentificationMode,
    }),
  );
  const otter = useProfileOtter(settings.sidebarOtter);
  const scene = useProfileScene(settings.sidebarScene);
  const stage = resolveSidebarStageBackdropVariant(useEnvironmentStageLabel());
  const notice = headerNotice(stage, settings.environmentIdentificationMode, gt);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the window preview when leaving Appearance without saving.
  useLayoutEffect(() => () => previewProfileAppearance(null), []);

  function choose(field: keyof ProjectProfileAppearance, value: string) {
    const next = { ...draft };
    if (value) next[field] = value;
    else delete next[field];
    previewProfileAppearance(Equal.equals(saved, next) ? null : next);
  }

  function save() {
    dispatch({ type: "set-appearance", id: profile.id, appearance: draft });
    previewProfileAppearance(null);
  }

  const palettes = cards.map(({ id, label, previews }) => ({
    id: id ?? "system",
    label,
    preview: previews.find(({ mode }) => mode === resolvedTheme) ?? previews[0]!,
  }));
  return (
    <SettingsSection id="profile-appearance" title={gt("Profile appearance")}>
      <div className="@container/sidebar-header space-y-3 px-3 py-3 sm:px-4 motion-reduce:[&_*]:transition-none">
        <div className="flex flex-col gap-3 @min-[32rem]/sidebar-header:flex-row @min-[32rem]/sidebar-header:items-center">
          <SidebarHeaderPreview otter={otter} scene={scene} />
          <div className="min-w-0 space-y-1 text-xs leading-normal text-pretty wrap-anywhere">
            <p>
              {gt(
                "Preview changes for {profile} in this window. Save to use them whenever you select this profile.",
                { profile: profile.name },
              )}
            </p>
            {notice ? <p className="text-muted-foreground">{notice}</p> : null}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 @min-[22rem]/sidebar-header:grid-cols-2">
          <AppearanceChoice
            label={gt("Theme")}
            value={draft.theme}
            options={palettes.map(({ id, label, preview }) => ({
              id,
              label,
              icon: <ThemePreviewCircle {...preview} className="size-4" />,
            }))}
            onChange={(value) => choose("theme", value)}
          />
          <AppearanceChoice
            label={gt("Accent")}
            inheritedLabel={gt("Theme accent")}
            value={draft.accent}
            options={palettes.map(({ id, label, preview }) => ({
              id,
              label,
              icon: (
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-full ring-1 ring-foreground/20"
                  style={{ backgroundColor: preview.colors.accent }}
                />
              ),
            }))}
            onChange={(value) => choose("accent", value)}
          />
          <AppearanceChoice
            label={gt("Otter")}
            value={draft.sidebarOtter}
            options={SidebarOtter.literals.map((id) => ({ id, label: m(OTTER_LABELS[id]) }))}
            onChange={(value) => choose("sidebarOtter", value)}
          />
          <AppearanceChoice
            label={gt("Scene")}
            value={draft.sidebarScene}
            options={SidebarScene.literals.map((id) => ({ id, label: m(SCENE_LABELS[id]) }))}
            onChange={(value) => choose("sidebarScene", value)}
          />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="me-auto">
            <Button
              size="sm"
              variant="ghost"
              disabled={!Object.keys(draft).length}
              onClick={() => previewProfileAppearance(profile.appearance ? {} : null)}
            >
              {gt("Reset all")}
            </Button>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!dirty}
            onClick={() => previewProfileAppearance(null)}
          >
            {gt("Cancel")}
          </Button>
          <Button size="sm" disabled={!dirty} onClick={save}>
            {gt("Save changes")}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}

interface AppearanceOption {
  id: string;
  label: string;
  icon?: ReactNode;
}

function AppearanceChoice({
  label,
  inheritedLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  inheritedLabel?: string;
  value: string | undefined;
  options: readonly AppearanceOption[];
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const choices: AppearanceOption[] = [
    { id: "", label: inheritedLabel ?? gt("Use default") },
    ...options,
  ];
  const selected = choices.find((option) => option.id === (value ?? ""));
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs font-medium">{label}</div>
      <Select
        value={value ?? ""}
        onValueChange={(id) => {
          if (typeof id === "string") onChange(id);
        }}
      >
        <SelectTrigger size="sm" aria-label={label}>
          {selected?.icon}
          <SelectValue>{selected?.label ?? gt("Unavailable · Using default")}</SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {choices.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              <span className="flex items-center gap-2">
                {option.icon}
                <span className="truncate">{option.label}</span>
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
