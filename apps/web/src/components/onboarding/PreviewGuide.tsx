import { msg, T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, BoxIcon, ChevronDownIcon } from "lucide-react";
import { lazy, startTransition, Suspense, useRef, useState, type ReactNode } from "react";
import { useWindowControlsInset } from "~/lib/windowControlsOverlay";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { PreviewWorktrees } from "./PreviewWorktrees";
import "./previewGuide.css";

const PreviewDiff = lazy(() => import("./PreviewDiff"));
const PreviewStudio = lazy(() => import("./PreviewStudio"));

const chapters = [
  {
    title: msg("Worktree threads"),
    docs: "thread-sidebar.md#inspect-agent-work",
    steps: [
      [
        "agents",
        msg("One task, two worktrees"),
        msg(
          "Ask two agents to work in separate worktrees. Expand the agent count under Free shipping to see their branches.",
        ),
      ],
      [
        "branches",
        msg("Open an agent’s thread"),
        msg("Select Shipping rule to see what changed on feat/shipping."),
      ],
      [
        "rule",
        msg("Check the tests"),
        msg("Shipping is free at $50. Open Boundary tests to check the cutoff."),
      ],
      [
        "tests",
        msg("Return to the parent thread"),
        msg("Select Free shipping to return to the original request without switching checkouts."),
      ],
      [
        "parent",
        msg("Revisit a finished agent"),
        msg(
          "Both conversations stay under Free shipping. Select either agent to review its work again.",
        ),
      ],
    ],
  },
  {
    title: msg("Editable diffs"),
    docs: "source-control.md#edit-a-change",
    steps: [
      [
        "changes",
        msg("Review a change"),
        msg("Open Changes to inspect the agent’s edit to shipping.ts."),
      ],
      [
        "pencil",
        msg("Edit during review"),
        msg("Select the pencil beside shipping.ts to edit the working copy directly in the diff."),
      ],
      [
        "edit",
        msg("See the whole file"),
        msg("Choose File to see the surrounding code without leaving the editor."),
      ],
      [
        "file",
        msg("Simplify the rule"),
        msg(
          "Try editing the sample, or choose Show edit to combine the two lines. Your files stay untouched.",
        ),
      ],
      [
        "saved",
        msg("Check the saved change"),
        msg("Loopy saves edits automatically. Select Diff to compare with the original."),
      ],
      [
        "compare",
        msg("Return to review"),
        msg("Review the changed lines, then select Done to close the editor."),
      ],
      [
        "review",
        msg("Review the result"),
        msg("You can select the pencil again to make another edit."),
      ],
    ],
  },
  {
    title: msg("Workflows"),
    docs: "studio.md#sketch-a-review-loop",
    steps: [
      [
        "approve",
        msg("Route approved plans"),
        msg("Drag the green connector from Approve to the top of Implement."),
      ],
      [
        "revise",
        msg("Handle feedback"),
        msg("Drag the yellow connector from Revise to the top of Revise plan."),
      ],
      [
        "loop",
        msg("Loop back for review"),
        msg("Connect the bottom of Revise plan to the top of Review plan."),
      ],
      [
        "complete",
        msg("Review loop complete"),
        msg(
          "Revised plans come back for approval. The editor saves the design without running agents.",
        ),
      ],
    ],
  },
] as const;

type Step = (typeof chapters)[number]["steps"][number][0];

export interface PreviewExampleProps {
  step: Step;
  go: (step: Step) => void;
  guide: ReactNode;
}

export default function PreviewGuide({ onDismiss }: { readonly onDismiss: () => void }) {
  const gt = useGT();
  const controlsInset = useWindowControlsInset();
  const popupRef = useRef<HTMLDivElement>(null);
  const m = useMessages();
  const [history, setHistory] = useState<Step[]>(["agents"]);
  const [draft, setDraft] = useState<string | null>(null);
  const current = history.at(-1)!;
  const step = current === "file" && draft !== null ? "saved" : current;
  const chapterIndex = chapters.findIndex((chapter) => chapter.steps.some(([id]) => id === step));
  const chapter = chapters[chapterIndex]!;
  const index = chapter.steps.findIndex(([id]) => id === step);
  const [, title, description] = chapter.steps[index]!;
  const nextChapter = chapters[chapterIndex + 1];
  const nextStep = chapter.steps[index + 1];
  const destination = nextStep?.[0] ?? nextChapter?.steps[0][0];

  function go(id: Step) {
    if (id !== step) startTransition(() => setHistory([...history, id]));
  }
  function next() {
    if (destination) go(destination);
    else onDismiss();
  }
  function back() {
    if (history.length > 1) startTransition(() => setHistory(history.slice(0, -1)));
  }

  const guide = (
    <section
      aria-label={gt("Explore Loopy Preview")}
      className="relative z-10 mx-auto flex min-h-0 w-full max-w-[22rem] flex-col rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl [@media(height<32rem)]:p-2.5"
    >
      <div className="flex shrink-0 items-center justify-between text-xs text-muted-foreground">
        <div className="-ms-2">
          <Menu>
            <MenuTrigger render={<Button variant="ghost-muted" size="compact" />}>
              {m(chapter.title)} <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="start">
              {chapters.map((item) => (
                <MenuItem key={item.docs} onClick={() => go(item.steps[0][0])}>
                  {m(item.title)}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </div>
        <span className="tabular-nums">
          {gt("{current} of {total}", { current: index + 1, total: chapter.steps.length })}
        </span>
      </div>
      <div aria-live="polite" aria-atomic="true" className="min-h-0 overflow-y-auto">
        <h2 key={step} className="mt-1 text-base font-semibold">
          {m(title)}
        </h2>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">{m(description)}</p>
      </div>
      <div className="mt-4 flex shrink-0 flex-wrap items-center justify-end gap-2 [@media(height<32rem)]:mt-2">
        <div className="me-auto -ms-2">
          <Button variant="ghost-muted" size="sm" onClick={onDismiss}>
            <T>Skip tour</T>
          </Button>
        </div>
        <Button size="sm" variant="outline" disabled={history.length === 1} onClick={back}>
          <T>Back</T>
        </Button>
        <Button size="sm" onClick={next}>
          {step === "file"
            ? gt("Show edit")
            : nextStep
              ? gt("Next")
              : nextChapter
                ? m(nextChapter.title)
                : gt("Finish tour")}
        </Button>
      </div>
    </section>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <DialogPopup
        ref={popupRef}
        initialFocus={popupRef}
        variant="workspace"
        showCloseButton={false}
        data-keybinding-capture=""
        style={controlsInset}
        onKeyDown={(event) => {
          // Keep workspace shortcuts away from the user's real thread while trying the sample.
          if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
          if (
            event.defaultPrevented ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.nativeEvent.isComposing ||
            !(event.target instanceof HTMLElement) ||
            !event.currentTarget.contains(event.target) ||
            event.target.closest(
              "input, textarea, [contenteditable], [role=group], [role=toolbar], [data-preview-editor]",
            )
          )
            return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            if (event.key === "ArrowLeft") back();
            else next();
          }
        }}
      >
        <DialogTitle className="sr-only">
          <T>Explore Loopy Preview</T>
        </DialogTitle>
        <div className="[-webkit-app-region:no-drag] absolute end-3 top-0 z-20 flex h-(--workspace-topbar-height) items-center gap-2">
          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
            <BoxIcon className="size-3.5" />
            <T>Sample project</T>
          </span>
          <Button
            size="compact"
            variant="ghost-muted"
            render={
              <a
                href={
                  step === "complete"
                    ? "https://github.com/aaf1007/loopy/issues/new"
                    : "https://github.com/aaf1007/loopy/blob/main/docs/user/" + chapter.docs
                }
                target="_blank"
                rel="noopener noreferrer"
              />
            }
          >
            {step === "complete" ? gt("Send feedback") : gt("View docs")} <ArrowUpRightIcon />
          </Button>
        </div>
        <Suspense fallback={<div className="m-auto p-4">{guide}</div>}>
          {chapter === chapters[0] ? (
            <PreviewWorktrees step={step} go={go} guide={guide} />
          ) : chapter === chapters[1] ? (
            <PreviewDiff
              step={step}
              go={go}
              guide={guide}
              draft={draft}
              onChange={setDraft}
              viewKey={current}
            />
          ) : (
            <PreviewStudio step={step} stepIndex={index} next={next} guide={guide} />
          )}
        </Suspense>
      </DialogPopup>
    </Dialog>
  );
}
