import { useState, type Ref, type ReactNode } from "react";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, FileCode2Icon, Maximize2Icon } from "lucide-react";
import type {
  CheckoutEvidence,
  CheckoutSubtotal,
  EnvironmentId,
  FixJob,
  FixPreview,
} from "@t3tools/contracts";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const usd = (cents: number) => "$" + (cents / 100).toFixed(2);

function CheckoutComparison({
  preview,
  viewport,
}: {
  preview: FixPreview;
  viewport: CheckoutEvidence["after"]["viewport"];
}) {
  const gt = useGT();
  const [side, setSide] = useState<"before" | "now">("now");
  const captures = [
    { id: "before", label: gt("Before · recorded") },
    { id: "now", label: gt("Now · this worktree") },
  ] as const;
  return (
    <div className="grid min-w-0 gap-2 @sm:grid-cols-2">
      <div className="flex min-w-0 flex-wrap justify-center gap-1 @sm:hidden">
        {captures.map(({ id, label }) => (
          <Button
            key={id}
            size="xs"
            variant={side === id ? "default" : "ghost"}
            aria-pressed={side === id}
            onClick={() => setSide(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {captures.map(({ id, label }) => (
        <figure key={id} className={side === id ? undefined : "hidden @sm:block"}>
          <figcaption className="mb-1 hidden text-center text-xs font-medium @sm:block">
            {label}
          </figcaption>
          <img
            className="mx-auto w-full max-w-96 rounded-lg border object-contain"
            style={{ aspectRatio: `${viewport.width} / ${viewport.height}` }}
            alt={label}
            src={"data:image/png;base64," + preview[id]}
          />
        </figure>
      ))}
    </div>
  );
}

export function FixProof({
  proof,
  environmentId,
  job,
  renderActions,
  worker,
  disclosure,
}: {
  proof: CheckoutEvidence;
  worker: boolean;
  disclosure: Ref<HTMLDetailsElement>;
  environmentId: EnvironmentId;
  job: FixJob;
  renderActions: (previewButton: ReactNode) => ReactNode;
}) {
  const gt = useGT();
  const { baseline, after } = proof;
  const [preview, setPreview] = useState<FixPreview | null>(null);
  const [selected, setSelected] = useState<CheckoutSubtotal>(5000);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const open = useAtomCommand(serverEnvironment.privateFixTry, { reportFailure: false });
  const run = async (subtotalCents: CheckoutSubtotal) => {
    if (loading) return;
    setSelected(subtotalCents);
    setFailed(false);
    setLoading(true);
    setPreview(null);
    const result = await open({
      environmentId,
      input: { jobId: job.jobId, revision: job.revision, afterId: after.id, subtotalCents },
    });
    setLoading(false);
    if (result._tag === "Success" && result.value.afterId === after.id) setPreview(result.value);
    else setFailed(true);
  };
  return (
    <div className="grid min-w-0 gap-2">
      <div className="grid min-w-0 gap-3">
        {(!worker || !after.diff) && (
          <p className="-mt-1 text-caption leading-5 tabular-nums">
            {after.observations[1]!.totalCents === 5000 &&
            after.observations[1]!.passed &&
            job.access === "repair"
              ? gt("Shipping is free at $50. The fix is private.")
              : baseline.observations[1]!.totalCents === after.observations[1]!.totalCents
                ? gt("The $50 order still totals {total}.", {
                    total: usd(after.observations[1]!.totalCents),
                  })
                : gt("At $50 the guest total went from {before} to {after}.", {
                    before: usd(baseline.observations[1]!.totalCents),
                    after: usd(after.observations[1]!.totalCents),
                  })}
          </p>
        )}
        {renderActions(
          <Button
            size={worker ? "action" : "pill"}
            variant={worker ? "action-outline" : "outline"}
            disabled={loading}
            onClick={() => (preview ? setPreview(null) : void run(selected))}
          >
            {loading ? gt("Opening checkout…") : preview ? gt("Close preview") : gt("Try checkout")}
            {worker && !preview && !loading && (
              <ArrowUpRightIcon aria-hidden className="size-3.5" />
            )}
          </Button>,
        )}
      </div>
      {failed && (
        <p role="alert" className="text-xs">
          {gt("The live preview is unavailable. Recheck the worktree.")}
        </p>
      )}
      {preview && (
        <div data-checkout-preview="" className="space-y-2 rounded-lg bg-background p-2">
          <div
            role="group"
            aria-label={gt("Subtotal")}
            className="flex flex-wrap items-center justify-center gap-1"
          >
            <span className="me-1 text-xs font-medium">{gt("Subtotal")}</span>
            {after.observations.map((row) => (
              <Button
                key={row.subtotalCents}
                size="xs"
                variant={row.subtotalCents === selected ? "default" : "ghost"}
                aria-pressed={row.subtotalCents === selected}
                onClick={() => void run(row.subtotalCents)}
              >
                {usd(row.subtotalCents)}
              </Button>
            ))}
          </div>
          <CheckoutComparison preview={preview} viewport={after.viewport} />
        </div>
      )}
      <details
        ref={disclosure}
        className="min-w-0 text-xs in-data-checkout-confirmed:not-open:hidden"
      >
        <summary className="min-h-6 cursor-pointer leading-6 text-foreground pointer-coarse:min-h-11 pointer-coarse:leading-11">
          {gt("Checks and changes")}
        </summary>
        <table className="my-2 w-full text-start tabular-nums">
          <thead>
            <tr className="*:text-start">
              <th>{gt("Subtotal")}</th>
              <th>{gt("Before")}</th>
              <th>{gt("After")}</th>
              <th>{gt("Expected")}</th>
            </tr>
          </thead>
          <tbody>
            {after.observations.map((row, index) => (
              <tr key={row.subtotalCents}>
                <td>{usd(row.subtotalCents)}</td>
                <td>{usd(baseline.observations[index]!.totalCents)}</td>
                <td>
                  {usd(row.totalCents)} {!row.passed && gt("Failed")}
                </td>
                <td>{usd(row.expectedTotalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-foreground/80">
          {gt("Chromium {version} · guest · {width} × {height} · exit {code}", {
            version: after.browserVersion,
            width: after.viewport.width,
            height: after.viewport.height,
            code: after.exitCode,
          })}
        </p>
        <p className="text-foreground/80">
          {gt("Checked {time} · revision {revision}", {
            time: new Date(after.finishedAt).toLocaleString(),
            revision: after.revision.slice(0, 10),
          })}
        </p>
        {after.diff && (
          <pre className="mt-2 max-w-full overflow-x-auto rounded-lg bg-muted p-2">
            {after.diff}
          </pre>
        )}
      </details>
    </div>
  );
}

export function CheckoutDiff({ diff, onReview }: { diff: string; onReview: () => void }) {
  const gt = useGT();
  const lines = diff
    .trimEnd()
    .split("\n")
    .filter(
      (line) => !line.startsWith("--- ") && !line.startsWith("+++ ") && !line.startsWith("@@ "),
    );
  const review = gt("Review changes");
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border text-xs">
      <div className="flex items-center gap-2 px-3 py-1">
        <FileCode2Icon className="size-3.5" aria-hidden />
        <span className="min-w-0 flex-1 truncate">checkout.html</span>
        <span className="tabular-nums">
          <span className="text-diff-addition-foreground">
            +{lines.filter((line) => line.startsWith("+")).length}
          </span>{" "}
          <span className="text-diff-deletion-foreground">
            −{lines.filter((line) => line.startsWith("-")).length}
          </span>
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button size="icon-xs" variant="ghost" onClick={onReview} aria-label={review} />
            }
          >
            <Maximize2Icon className="size-3.5" aria-hidden />
          </TooltipTrigger>
          <TooltipPopup>{review}</TooltipPopup>
        </Tooltip>
      </div>
      <pre className="overflow-x-auto leading-6">
        {lines.map((line) => (
          <span
            key={line}
            className={cn(
              "block min-w-full w-fit px-3",
              line.startsWith("-") && "bg-destructive/10",
              line.startsWith("+") && "bg-success/10",
            )}
          >
            {line}
          </span>
        ))}
      </pre>
    </div>
  );
}
