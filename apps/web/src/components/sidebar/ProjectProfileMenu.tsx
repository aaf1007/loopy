import { useAtomValue } from "@effect/atom-react";
import type { ProjectProfile } from "@t3tools/client-runtime/state/project-profiles";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  EllipsisIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { isStrayEscape } from "../../lib/escapeKey";
import { cn } from "../../lib/utils";
import { projectIconColorClassName } from "../../projectIconColors";
import { useUiStateStore } from "../../uiStateStore";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { openProjectProfileEditor } from "./projectProfileEditorState";

export function ProjectProfileMenu({
  items,
  activeId,
  onSelect,
}: {
  items: readonly { profile: ProjectProfile; status: string | null }[];
  activeId: string | null;
  onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const dispatch = useUiStateStore((state) => state.dispatchProjectProfile);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<ProjectProfile | null>(null);
  const label = gt("Project profiles");
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "projectProfile.switch",
  );
  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next, eventDetails) => {
          if (eventDetails.reason === "escape-key" && isStrayEscape(eventDetails.event)) {
            return eventDetails.cancel();
          }
          setOpen(next);
        }}
      >
        <SharedTooltipTrigger
          label={shortcut ? `${label} (${shortcut})` : label}
          render={
            <PopoverTrigger
              render={<Button variant="ghost-muted" size="icon-xs" aria-label={label} />}
            />
          }
        >
          <EllipsisIcon />
        </SharedTooltipTrigger>
        <PopoverPopup
          side="top"
          align="end"
          width="sm"
          padding="none"
          aria-label={label}
          touchBackdrop
        >
          <div className="p-1">
            {items.map(({ profile, status }, index) => (
              <div key={profile.id} className="flex items-center">
                <button
                  type="button"
                  className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
                  aria-pressed={profile.id === activeId}
                  onClick={() => {
                    onSelect(profile.id);
                    setOpen(false);
                  }}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 shrink-0 rounded-full bg-current",
                      projectIconColorClassName(profile.color),
                    )}
                  />
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    {profile.name}
                    {status ? (
                      <span className="block text-xs text-muted-foreground">{status}</span>
                    ) : null}
                  </span>
                  {profile.id === activeId ? (
                    <CheckIcon aria-hidden className="size-4 shrink-0" />
                  ) : null}
                </button>
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        variant="ghost-muted"
                        size="icon"
                        aria-label={gt("More actions for {name}", { name: profile.name })}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup side="right" align="start">
                    <MenuItem
                      onClick={() => {
                        setOpen(false);
                        openProjectProfileEditor({ profile });
                      }}
                    >
                      <PencilIcon />
                      <T>Edit</T>
                    </MenuItem>
                    <MenuItem
                      disabled={index === 0}
                      onClick={() =>
                        dispatch({ type: "reorder", id: profile.id, toIndex: index - 1 })
                      }
                    >
                      <ArrowUpIcon />
                      <T>Move up</T>
                    </MenuItem>
                    <MenuItem
                      disabled={index === items.length - 1}
                      onClick={() =>
                        dispatch({ type: "reorder", id: profile.id, toIndex: index + 1 })
                      }
                    >
                      <ArrowDownIcon />
                      <T>Move down</T>
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      variant="destructive"
                      onClick={() => {
                        setOpen(false);
                        setRemoving(profile);
                      }}
                    >
                      <Trash2Icon />
                      {gt("Remove profile")}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </div>
            ))}
          </div>
        </PopoverPopup>
      </Popover>
      <AlertDialog
        open={removing !== null}
        onOpenChange={(next) => {
          if (!next) setRemoving(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {gt("Remove “{name}”?", { name: removing?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Only the profile will be removed. Your projects, conversations and drafts will stay
                intact.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<AlertDialogAction variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing) dispatch({ type: "delete", id: removing.id });
                setRemoving(null);
              }}
            >
              {gt("Remove profile")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
