import type {
  IssueQueueNodeId,
  IssueQueuePreview,
  IssueQueuePreviewNode,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";

import { IssueStateGlyph } from "../issuePresentation";
import { queueIssueName, queueSteps, queueWaitText } from "./issueQueue.logic";

/** Which issue waits for which, in the order they can start, with every link open to change. */
export function IssueQueueGraph({
  preview,
  scope,
  disabled,
  onChangeLinks,
}: {
  preview: IssueQueuePreview;
  scope: string;
  disabled: boolean;
  onChangeLinks: (key: string, waitsFor: ReadonlyArray<IssueQueueNodeId>) => void;
}) {
  const gt = useGT();
  const steps = queueSteps(preview.nodes);
  const outside = preview.nodes.filter((node) => !node.queued);
  return (
    <div className="flex flex-col gap-3">
      {steps.map((nodes, index) => (
        <section key={nodes[0]!.id} className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">
            {index === 0 ? gt("Starts first") : gt("Step {number}", { number: index + 1 })}
          </h3>
          <ul className="flex flex-col divide-y rounded-lg border">
            {nodes.map((node) => (
              <QueuedIssue
                key={node.id}
                node={node}
                nodes={preview.nodes}
                scope={scope}
                disabled={disabled}
                onChangeLinks={(waitsFor) => onChangeLinks(node.key, waitsFor)}
              />
            ))}
          </ul>
        </section>
      ))}
      {outside.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">
            <T>Not in this queue</T>
          </h3>
          <ul className="flex flex-col divide-y rounded-lg border">
            {outside.map((node) => (
              <OutsideIssue
                key={node.id}
                node={node}
                queue={{ scope, baseBranch: preview.baseBranch }}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function QueuedIssue({
  node,
  nodes,
  scope,
  disabled,
  onChangeLinks,
}: {
  node: IssueQueuePreviewNode;
  nodes: ReadonlyArray<IssueQueuePreviewNode>;
  scope: string;
  disabled: boolean;
  onChangeLinks: (waitsFor: ReadonlyArray<IssueQueueNodeId>) => void;
}) {
  const gt = useGT();
  const addable = nodes.filter(
    (other) => other.queued && other.id !== node.id && !node.waitsFor.includes(other.id),
  );
  return (
    <li className="flex flex-col gap-1.5 px-3 py-2">
      <IssueTitle node={node} />
      <div className="flex flex-wrap items-center gap-1 ps-6 text-xs text-muted-foreground">
        {node.waitsFor.length > 0 ? <T>Waits for</T> : <T>Waits for nothing</T>}
        {node.waitsFor.map((id) => {
          const issue = queueIssueName(id, scope);
          return (
            <Badge
              key={id}
              variant="secondary"
              render={
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={gt("Stop {issue} waiting for {prerequisite}", {
                    issue: node.displayKey,
                    prerequisite: issue,
                  })}
                  onClick={() => onChangeLinks(node.waitsFor.filter((other) => other !== id))}
                />
              }
            >
              {issue}
              <XIcon aria-hidden />
            </Badge>
          );
        })}
        {addable.length > 0 ? (
          <Menu>
            <MenuTrigger
              disabled={disabled}
              render={<Button size="icon-micro" variant="ghost-muted" />}
              aria-label={gt("Make {issue} wait for another issue", { issue: node.displayKey })}
            >
              <PlusIcon />
            </MenuTrigger>
            <MenuPopup align="start">
              {addable.map((other) => (
                <MenuItem
                  key={other.id}
                  onClick={() => onChangeLinks([...node.waitsFor, other.id])}
                >
                  {other.displayKey} {other.title}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        ) : null}
      </div>
    </li>
  );
}

function OutsideIssue({
  node,
  queue,
}: {
  node: IssueQueuePreviewNode;
  queue: { readonly scope: string; readonly baseBranch: string };
}) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <li className="flex flex-col gap-0.5 px-3 py-2">
      <IssueTitle node={node} />
      <p className="ps-6 text-xs text-muted-foreground">
        {node.waiting === null
          ? gt("Its change is in {branch}.", { branch: queue.baseBranch })
          : queueWaitText(node.waiting, queue, resolve)}
      </p>
    </li>
  );
}

function IssueTitle({ node }: { node: IssueQueuePreviewNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      <IssueStateGlyph state={node.state} />
      <span className="shrink-0 tabular-nums text-muted-foreground">{node.displayKey}</span>
      <span className="truncate">{node.title}</span>
    </div>
  );
}
