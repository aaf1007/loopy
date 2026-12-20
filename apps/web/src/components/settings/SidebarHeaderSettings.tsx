import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import {
  DEFAULT_UNIFIED_SETTINGS,
  SidebarOtter,
  SidebarScene,
  type EnvironmentIdentificationMode,
} from "@t3tools/contracts/settings";
import { msg, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import loopyIconDark from "../../../../../assets/loopy/illustrated/app-icon-dark.svg";
import loopyIconLight from "../../../../../assets/loopy/illustrated/app-icon-light.svg";
import { APP_BASE_NAME } from "../../branding";
import {
  resolveSidebarStageBackdropVariant,
  SidebarOtterImage,
  SidebarSceneArt,
  SidebarSceneBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { RadioGroup } from "../ui/radio-group";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export const OTTER_LABELS: Record<SidebarOtter, string> = {
  floating: msg("Floating", { $context: "an otter floating on its back" }),
  sunny: msg("Sunny", { $context: "otter name" }),
  scout: msg("Scout", { $context: "otter name" }),
  pip: msg("Pip", { $context: "otter name" }),
  clover: msg("Clover", { $context: "otter name" }),
  bolt: msg("Bolt", { $context: "otter name" }),
  echo: msg("Echo", { $context: "otter name" }),
  icon: msg("App icon"),
};

export const SCENE_LABELS: Record<SidebarScene, string> = {
  "golden-hour": msg("Golden hour"),
  "kelp-bay": msg("Kelp bay"),
  aurora: msg("Aurora", { $context: "northern lights scene" }),
  "night-sky": msg("Night sky"),
  blueprint: msg("Blueprint"),
};

const TILE_CLASS_NAME =
  "group/tile relative flex min-w-0 cursor-pointer flex-col items-stretch gap-1.5 rounded-xl border border-border/70 bg-card/60 p-1.5 outline-none transition-colors hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-5 focus-visible:outline-foreground/60 data-checked:border-transparent data-checked:bg-accent/30 data-checked:ring-2 data-checked:ring-inset data-checked:ring-ring";

export function SidebarHeaderSettings() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const stage = resolveSidebarStageBackdropVariant(useEnvironmentStageLabel());
  const notice = headerNotice(stage, settings.environmentIdentificationMode, gt);

  return (
    <SettingsSection id="appearance-sidebar-header" title={gt("Sidebar header")}>
      <div className="@container/sidebar-header px-3 py-3 sm:px-4">
        <div className="flex flex-col gap-3 @min-[32rem]/sidebar-header:flex-row @min-[32rem]/sidebar-header:items-center @min-[32rem]/sidebar-header:gap-4">
          <SidebarHeaderPreview otter={settings.sidebarOtter} scene={settings.sidebarScene} />
          <div className="min-w-0 space-y-1 text-xs leading-normal text-pretty">
            <p className="text-muted-foreground">
              {gt(
                "Pick the otter and the scene at the top of the sidebar. They stay when you switch themes.",
              )}
            </p>
            {notice ? <p className="font-medium text-foreground">{notice}</p> : null}
          </div>
        </div>
      </div>
      <SettingsRow
        {...searchableSetting("sidebar-otter")}
        devicePreference
        title={gt("Otter")}
        resetAction={
          settings.sidebarOtter !== DEFAULT_UNIFIED_SETTINGS.sidebarOtter ? (
            <SettingResetButton
              ariaLabel={gt("Reset otter to default")}
              onClick={() =>
                updateSettings({ sidebarOtter: DEFAULT_UNIFIED_SETTINGS.sidebarOtter })
              }
            />
          ) : null
        }
      >
        <TileGroup
          label={gt("Otter")}
          minTileWidth="small"
          value={settings.sidebarOtter}
          onValueChange={(value) => {
            const otter = SidebarOtter.literals.find((candidate) => candidate === value);
            if (otter) updateSettings({ sidebarOtter: otter });
          }}
        >
          {SidebarOtter.literals.map((otter) => (
            <Tile key={otter} value={otter} label={m(OTTER_LABELS[otter])}>
              <span className="grid h-12 place-items-center rounded-lg bg-muted/60">
                {otter === "icon" ? (
                  <>
                    <img alt="" className="size-8 dark:hidden" src={loopyIconLight} />
                    <img alt="" className="hidden size-8 dark:block" src={loopyIconDark} />
                  </>
                ) : (
                  <SidebarOtterImage otter={otter} className="h-9 w-auto max-w-full" />
                )}
              </span>
            </Tile>
          ))}
        </TileGroup>
      </SettingsRow>
      <SettingsRow
        {...searchableSetting("sidebar-scene")}
        devicePreference
        title={gt("Scene")}
        resetAction={
          settings.sidebarScene !== DEFAULT_UNIFIED_SETTINGS.sidebarScene ? (
            <SettingResetButton
              ariaLabel={gt("Reset scene to default")}
              onClick={() =>
                updateSettings({ sidebarScene: DEFAULT_UNIFIED_SETTINGS.sidebarScene })
              }
            />
          ) : null
        }
      >
        <TileGroup
          label={gt("Scene")}
          minTileWidth="large"
          value={settings.sidebarScene}
          onValueChange={(value) => {
            const scene = SidebarScene.literals.find((candidate) => candidate === value);
            if (scene) updateSettings({ sidebarScene: scene });
          }}
        >
          {SidebarScene.literals.map((scene) => (
            <Tile key={scene} value={scene} label={m(SCENE_LABELS[scene])}>
              <span className="relative block h-12 overflow-hidden rounded-lg bg-sidebar">
                <SidebarSceneArt scene={scene} />
              </span>
            </Tile>
          ))}
        </TileGroup>
      </SettingsRow>
    </SettingsSection>
  );
}

export function headerNotice(
  stage: ReturnType<typeof resolveSidebarStageBackdropVariant>,
  mode: EnvironmentIdentificationMode,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (stage !== "preview") return gt("Only Preview builds show this header in the sidebar.");
  if (mode !== "artwork") {
    return gt("Set Environment identification to Preview artwork to show this header.");
  }
  return null;
}

export function SidebarHeaderPreview({
  otter,
  scene,
}: {
  otter: SidebarOtter;
  scene: SidebarScene;
}) {
  return (
    <div
      aria-hidden
      className="relative h-[4.5rem] w-full shrink-0 overflow-hidden rounded-lg border border-border/60 bg-sidebar @min-[32rem]/sidebar-header:w-64"
      data-sidebar-header-preview={`${scene} ${otter}`}
    >
      <SidebarSceneBackdrop scene={scene} />
      <div className="relative z-10 flex h-12 items-center gap-1 px-3 text-white">
        {otter === "icon" ? (
          <>
            <img alt="" className="size-6 shrink-0 dark:hidden" src={loopyIconLight} />
            <img alt="" className="hidden size-6 shrink-0 dark:block" src={loopyIconDark} />
          </>
        ) : (
          <SidebarOtterImage otter={otter} className="h-7 w-auto shrink-0" />
        )}
        <span className="truncate text-sm font-semibold tracking-tight">{APP_BASE_NAME}</span>
        <ArrowLeftIcon className="ms-2 size-3.5 shrink-0 text-white/90" />
        <ArrowRightIcon className="ms-2 size-3.5 shrink-0 text-white/90" />
      </div>
    </div>
  );
}

function TileGroup({
  label,
  minTileWidth,
  value,
  onValueChange,
  children,
}: {
  label: string;
  minTileWidth: "small" | "large";
  value: string;
  onValueChange: (value: unknown) => void;
  children: ReactNode;
}) {
  return (
    <div className="pt-2 pb-3">
      <RadioGroup
        aria-label={label}
        value={value}
        onValueChange={onValueChange}
        className={
          minTileWidth === "small"
            ? "grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))]"
            : "grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))]"
        }
      >
        {children}
      </RadioGroup>
    </div>
  );
}

function Tile({ value, label, children }: { value: string; label: string; children: ReactNode }) {
  return (
    <RadioPrimitive.Root value={value} className={TILE_CLASS_NAME}>
      {children}
      <span className="truncate px-0.5 text-center text-xs font-medium text-muted-foreground group-data-checked/tile:text-foreground">
        {label}
      </span>
      <RadioPrimitive.Indicator
        aria-hidden
        className="absolute top-2.5 right-2.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground shadow-xs data-unchecked:hidden"
      >
        <CheckIcon className="size-3" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  );
}
