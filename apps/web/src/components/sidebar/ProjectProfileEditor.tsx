import {
  savedViewNameError,
  SAVED_VIEW_NAME_MAX_LENGTH,
} from "@t3tools/client-runtime/saved-views";
import {
  PROJECT_PROFILE_COLORS,
  PROJECT_PROFILE_ICONS,
  type ProjectProfile,
} from "@t3tools/client-runtime/state/project-profiles";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { clearSearchOnEscape } from "../../lib/escapeKey";
import { cn, randomUUID } from "../../lib/utils";
import { PROJECT_ICON_COLORS } from "../../projectIconColors";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { DialogFooter, DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { profileIcons, profileIconKey } from "./projectProfileIcons";

export function ProjectProfileEditor({
  profile,
  profiles,
  initialKeys,
  groups,
  onClose,
}: {
  profile: ProjectProfile | undefined;
  profiles: readonly ProjectProfile[];
  initialKeys: readonly string[];
  groups: readonly SidebarProjectSnapshot[];
  onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const dispatch = useUiStateStore((state) => state.dispatchProjectProfile);
  const [name, setName] = useState(profile?.name ?? "");
  const [color, setColor] = useState(
    profile?.color ?? PROJECT_PROFILE_COLORS[profiles.length % PROJECT_PROFILE_COLORS.length]!,
  );
  const [icon, setIcon] = useState(() =>
    profile
      ? profileIconKey(profile)
      : (PROJECT_PROFILE_ICONS.find(
          (key) => !profiles.some((item) => profileIconKey(item) === key),
        ) ?? profileIconKey({ color })),
  );
  const [editedKeys, setEditedKeys] = useState<readonly string[] | null>(null);
  const projectKeys = editedKeys ?? initialKeys;
  const [query, setQuery] = useState("");
  const nameId = useId();
  const errorId = useId();
  const searchId = useId();
  const error = savedViewNameError(name, profiles, profile?.id, messages);
  const selected = new Set(projectKeys);
  const options = groups.map((group) => ({
    key: group.projectKey,
    label: group.displayName,
    detail: [...group.remoteEnvironmentLabels, group.workspaceRoot].join(" · "),
  }));
  const available = new Set(options.map((option) => option.key));
  const search = query.trim().toLocaleLowerCase();
  const matches = [
    ...options,
    ...initialKeys
      .filter((key) => !available.has(key))
      .map((key) => ({
        key,
        label: key,
        detail: gt("Unavailable"),
      })),
  ].filter(({ label, detail }) => (label + " " + detail).toLocaleLowerCase().includes(search));

  function save() {
    if (error) return;
    if (profile) {
      const { id } = profile;
      if (name.trim() !== profile.name) dispatch({ type: "rename", id, name });
      if (icon !== profile.icon) dispatch({ type: "set-icon", id, icon });
      if (color !== profile.color) dispatch({ type: "recolor", id, color });
      if (editedKeys) dispatch({ type: "set-membership", id, projectKeys });
    } else {
      const id = randomUUID();
      dispatch({ type: "create", profile: { id, name, icon, color, projectKeys } });
      dispatch({ type: "select", id });
    }
    onClose();
  }

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {profile ? gt("Edit project profile") : gt("New project profile")}
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-2">
          <Label htmlFor={nameId}>{gt("Name")}</Label>
          <Input
            id={nameId}
            autoFocus
            maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
            value={name}
            aria-invalid={Boolean(name && error)}
            aria-describedby={name && error ? errorId : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          {name && error ? (
            <p id={errorId} role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">
            <T>Icon</T>
          </legend>
          <div className="flex flex-wrap gap-1">
            {PROJECT_PROFILE_ICONS.map((key) => {
              const { Icon, label } = profileIcons[key];
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={messages(label)}
                  aria-pressed={key === icon}
                  className="grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent aria-pressed:bg-accent aria-pressed:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:size-10"
                  onClick={() => setIcon(key)}
                >
                  <Icon aria-hidden className="size-4" />
                </button>
              );
            })}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">
            <T>Color</T>
          </legend>
          <div className="flex flex-wrap gap-1">
            {PROJECT_PROFILE_COLORS.map((value) => {
              const option = PROJECT_ICON_COLORS.find((item) => item.value === value)!;
              return (
                <button
                  type="button"
                  key={value}
                  aria-label={messages(option.label)}
                  aria-pressed={value === color}
                  onClick={() => setColor(value)}
                  className="grid size-8 cursor-pointer place-items-center rounded-full border-2 border-transparent outline-none aria-pressed:border-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:size-10"
                >
                  <span className={cn("size-5 rounded-full", option.swatchClassName)} />
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="flex flex-col gap-2">
          <Label htmlFor={searchId}>
            {gt("Projects")} ({selected.size})
          </Label>
          <Input
            id={searchId}
            type="text"
            role="searchbox"
            enterKeyHint="search"
            aria-label={gt("Search projects")}
            placeholder={gt("Search projects")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => clearSearchOnEscape(event, query, () => setQuery(""))}
          />
          <div className="max-h-60 overflow-y-auto overscroll-contain">
            {matches.map(({ key, label, detail }) => (
              <label
                key={key}
                className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-accent"
              >
                <Checkbox
                  aria-label={label}
                  checked={selected.has(key)}
                  onCheckedChange={(checked) =>
                    setEditedKeys(
                      checked ? [...projectKeys, key] : projectKeys.filter((item) => item !== key),
                    )
                  }
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm">{label}</span>
                  <span className="block text-xs wrap-anywhere text-muted-foreground">
                    {detail}
                  </span>
                </span>
              </label>
            ))}
            {!matches.length ? (
              <p className="py-3 text-center text-sm text-muted-foreground">
                {search ? gt("No results found.") : gt("No projects yet")}
              </p>
            ) : null}
          </div>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" disabled={error !== null}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </form>
  );
}
