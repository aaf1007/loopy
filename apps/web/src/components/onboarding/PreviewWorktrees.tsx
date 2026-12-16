import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, CopyIcon } from "lucide-react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import ChatMarkdown from "../ChatMarkdown";
import { OpenAI } from "../Icons";
import { ProjectMonogram } from "../ProjectMonogram";
import { SidebarStageBackdrop } from "../SidebarStageBackdrop";
import { SidebarAgentRow, SidebarAgentToggle } from "../sidebar/SidebarAgentRow";
import { SidebarBrandMark } from "../sidebar/SidebarChrome";
import { Button } from "../ui/button";
import type { PreviewExampleProps } from "./PreviewGuide";

const coordinator = {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample thread name referenced in the conversation.
  title: "Free shipping",
  prompt:
    "Use two agents in separate worktrees. Have one add free shipping on orders of $50 or more and the other write boundary tests. Keep this thread as coordinator. Don’t push or merge.",
  response:
    "Both agents finished on their own branches.\n\n- **Shipping rule** updated `shipping.ts` on `feat/shipping`.\n- **Boundary tests** covered $49.99, $50 and $50.01 on `test/shipping`.\n\nYou can review each change before merging.",
};
const rule = {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample thread name referenced in the conversation.
  title: "Shipping rule",
  branch: "feat/shipping",
  id: "rule",
  prompt: "Update the shipping cost for orders of $50 or more.",
  response:
    "I updated `shipping.ts`. Orders of $50 or more ship free. Smaller orders still cost $5 to ship.\n\n```ts\nexport function shippingCost(subtotal: number) {\n  if (subtotal >= 50) return 0;\n  return 5;\n}\n```",
} as const;
const tests = {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample thread name referenced in the conversation.
  title: "Boundary tests",
  branch: "test/shipping",
  id: "tests",
  prompt: "Test the free shipping threshold.",
  response:
    "I added three cases to `shipping.test.ts`.\n\n| Order total | Shipping cost |\n| --- | --- |\n| $49.99 | $5 |\n| $50.00 | Free |\n| $50.01 | Free |\n\nThe tests cover orders just below, at and above the threshold.",
} as const;
const project = "Storefront";

export function PreviewConversation({
  thread,
  copy = false,
}: {
  thread: { prompt: string; response: string };
  copy?: boolean;
}) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-6 text-sm md:px-10 md:py-10">
      <div className="flex flex-col items-end gap-1.5">
        <div
          className="max-w-[85%] rounded-2xl bg-message px-3 py-3 text-message-foreground leading-relaxed"
          lang="en"
        >
          {thread.prompt}
        </div>
        {copy && (
          <Button
            size="compact"
            variant="ghost-muted"
            onClick={() => copyToClipboard(thread.prompt)}
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
            {isCopied ? <T>Copied</T> : <T>Copy prompt</T>}
          </Button>
        )}
      </div>
      <div lang="en">
        <ChatMarkdown text={thread.response} cwd={undefined} />
      </div>
    </div>
  );
}

export function PreviewWorktrees({ step, go, guide }: PreviewExampleProps) {
  const gt = useGT();
  const expanded = step !== "agents";
  const thread = step === "rule" ? rule : step === "tests" ? tests : coordinator;
  const parent = thread === coordinator;
  const target = step === "branches" ? "rule" : step === "rule" ? "tests" : null;
  return (
    <div data-preview-worktrees="" className="grid min-h-0 flex-1">
      <div className="drag-region relative flex h-(--workspace-topbar-height) items-center bg-sidebar ps-(--workspace-controls-left)">
        <SidebarStageBackdrop variant="preview" />
        <span className="relative">
          <SidebarBrandMark variant="preview" />
        </span>
      </div>
      <div className="min-h-0 overflow-y-auto md:contents">
        <aside className="min-h-0 bg-sidebar text-sidebar-foreground md:border-e md:border-sidebar-border">
          <div className="px-3 pb-2 md:pt-6">
            <div className="mb-4 hidden px-1.5 text-2xs font-semibold tracking-wider text-sidebar-muted-foreground uppercase md:block">
              <T>Projects</T>
            </div>
            <div className="flex h-8 items-center gap-2 px-1.5 text-sm font-medium">
              <ProjectMonogram text="ST" color="emerald" />
              {project}
              <ChevronDownIcon className="size-3 text-sidebar-muted-foreground" />
            </div>
            <div className="ms-2.5 border-s border-sidebar-border ps-2">
              <button
                type="button"
                aria-current={parent ? "page" : undefined}
                className={cn(
                  "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-2 text-left text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  parent && "bg-sidebar-row-active",
                  step === "tests" && "ring-2 ring-primary ring-offset-2 ring-offset-sidebar",
                )}
                onClick={() => {
                  if (!parent) go("parent");
                }}
              >
                <OpenAI className="size-3.5 opacity-60" />
                {coordinator.title}
              </button>
              <div className="@container ms-2.5 border-s border-sidebar-border ps-1">
                <div
                  className={cn(
                    "rounded-sm",
                    !expanded && "ring-2 ring-primary ring-offset-2 ring-offset-sidebar",
                  )}
                >
                  <SidebarAgentToggle
                    expanded={expanded}
                    onToggle={() => go(expanded ? "agents" : "branches")}
                    label={
                      expanded
                        ? gt("{count} done", { count: 2 })
                        : gt("{count, plural, one {{count} agent} other {{count} agents}}", {
                            count: 2,
                          })
                    }
                  />
                </div>
                {expanded &&
                  [rule, tests].map((child) => (
                    <div
                      key={child.id}
                      className={cn(
                        "rounded-(--control-radius)",
                        child.id === target &&
                          "ring-2 ring-primary ring-offset-2 ring-offset-sidebar",
                      )}
                    >
                      <SidebarAgentRow
                        active={child === thread}
                        title={child.title}
                        branch={child.branch}
                        description={child.title + " · " + child.branch}
                        state="done"
                        provider={<OpenAI className="size-3.5 opacity-60" />}
                        onOpen={() => go(child.id)}
                      />
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </aside>
        <div data-preview-conversation="" className="min-h-0 md:overflow-y-auto" key={thread.title}>
          <div className="drag-region hidden h-(--workspace-topbar-height) items-center gap-2 px-5 pe-64 text-sm font-medium md:flex">
            <ProjectMonogram text="ST" color="emerald" />
            <span className="truncate text-muted-foreground">
              {project} / {coordinator.title}
            </span>
            {!parent && <span className="truncate">/ {thread.title}</span>}
          </div>
          <PreviewConversation thread={thread} copy={parent} />
        </div>
      </div>
      <div data-preview-coach="" className="min-h-0">
        <div className="flex max-h-[48dvh] flex-col p-3 md:max-h-full md:p-4 lg:w-[21rem] xl:w-[23rem] [@media(height<32rem)]:max-h-[48dvh] [@media(height<32rem)]:p-2">
          {guide}
        </div>
      </div>
    </div>
  );
}
