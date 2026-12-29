import type { CheckoutEvidence, FixJob } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Code } from "./CardParts";

export const usd = (cents: number) => "$" + (cents / 100).toFixed(2);

const boundary = (run: CheckoutEvidence["after"]) =>
  run.observations.find(({ subtotalCents }) => subtotalCents === 5000);

export function CheckoutSummary(props: {
  readonly proof: CheckoutEvidence;
  readonly access: FixJob["access"];
}) {
  const gt = useGT();
  const before = boundary(props.proof.baseline);
  const after = boundary(props.proof.after);
  if (!before || !after) return null;
  return (
    <Text textRole="footnote">
      {after.totalCents === 5000 && after.passed && props.access === "repair"
        ? gt("Shipping is free at $50. The fix is private.")
        : before.totalCents === after.totalCents
          ? gt("The $50 order still totals {total}.", { total: usd(after.totalCents) })
          : gt("At $50 the guest total went from {before} to {after}.", {
              before: usd(before.totalCents),
              after: usd(after.totalCents),
            })}
    </Text>
  );
}

/** The host's own observations, one spoken row per subtotal. */
export function CheckoutChecks({ proof }: { readonly proof: CheckoutEvidence }) {
  const gt = useGT();
  const { baseline, after } = proof;
  const headings = [gt("Subtotal"), gt("Before"), gt("After"), gt("Expected")];
  return (
    <View className="gap-1.5">
      <View className="flex-row gap-2">
        {headings.map((heading) => (
          <Text key={heading} textRole="caption" className="flex-1 font-t3-medium">
            {heading}
          </Text>
        ))}
      </View>
      {after.observations.map((row) => {
        const before = baseline.observations.find(
          ({ subtotalCents }) => subtotalCents === row.subtotalCents,
        );
        const cells = [
          usd(row.subtotalCents),
          before ? usd(before.totalCents) : "–",
          row.passed ? usd(row.totalCents) : `${usd(row.totalCents)} ${gt("Failed")}`,
          usd(row.expectedTotalCents),
        ];
        return (
          <View
            key={row.subtotalCents}
            accessible
            accessibilityLabel={headings.map((heading, at) => `${heading} ${cells[at]}`).join(", ")}
            className="flex-row gap-2"
          >
            {cells.map((cell, at) => (
              <Text key={headings[at]} textRole="caption" className="flex-1">
                {cell}
              </Text>
            ))}
          </View>
        );
      })}
      <Text textRole="caption" className="text-foreground-muted">
        {gt("Chromium {version} · guest · {width} × {height} · exit {code}", {
          version: after.browserVersion,
          width: after.viewport.width,
          height: after.viewport.height,
          code: after.exitCode,
        })}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {gt("Checked {time} · revision {revision}", {
          time: new Date(after.finishedAt).toLocaleString(),
          revision: after.revision.slice(0, 10),
        })}
      </Text>
      {after.diff ? (
        <ScrollView horizontal className="rounded-lg bg-card">
          <View className="p-2">
            <Code>{after.diff}</Code>
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}
