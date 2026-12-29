import { fixRunning, type BotSummary, type FixJob, type RepairItem } from "@t3tools/contracts";

export type HomeJob = BotSummary["checkout"] | BotSummary["repair"] | BotSummary["dailyCheck"];
export type HomeJobStatus = NonNullable<HomeJob>["status"];
export type Visibility = { demo: boolean; repairs: boolean; daily: boolean };

export function homeJob(
  bot: Pick<BotSummary, "enabled" | "dailyCheck" | "repair" | "checkout">,
  show: Visibility,
): HomeJob {
  if (!bot.enabled) return;
  const checkout = show.demo ? bot.checkout : undefined;
  const repair = show.repairs ? bot.repair : undefined;
  let job = repair ?? checkout;
  if (repair && checkout) {
    const priority =
      attentionFor(checkout.status) !== attentionFor(repair.status)
        ? attentionFor(repair.status)
        : repair.updatedAt >= checkout.updatedAt;
    job = priority ? repair : checkout;
  }
  const daily = show.daily ? bot.dailyCheck : undefined;
  if (!daily || !job) return job ?? daily;
  if (attentionFor(job.status) || job.status === "working") return job;
  return attentionFor(daily.status) || daily.updatedAt > job.updatedAt ? daily : job;
}

export function attentionFor(status: HomeJobStatus | undefined) {
  return (
    status === "approval" ||
    status === "waiting" ||
    status === "dailyReview" ||
    status === "dailyAttention" ||
    status === "repairFailed" ||
    status === "fileFailed" ||
    status === "failed" ||
    status === "stale" ||
    status === "unavailable"
  );
}

// The feed can confirm a running worker before its approval RPC returns. The next stage needs
// independent actions so a delayed response cannot disable Stop or overwrite its outcome.
export function jobActionKey(job: FixJob | RepairItem["job"]) {
  if (!("jobId" in job)) return job.id + (job.phase === "pending" ? "/consent" : "/worker");
  const stage = job.phase === "proposed" ? "consent" : fixRunning(job.phase) ? "working" : "result";
  return job.jobId + "/" + stage;
}
