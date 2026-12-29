import type {
  CheckoutEvidence,
  CheckoutSubtotal,
  EnvironmentId,
  FixJob,
  FixPreview,
} from "@t3tools/contracts";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { cn } from "../../../lib/cn";
import { serverEnvironment } from "../../../state/server";
import { usd } from "./CheckoutEvidence";
import { useHostAction, useHostReady } from "./useHostAction";

interface TryCheckoutProps {
  readonly environmentId: EnvironmentId;
  readonly job: FixJob;
  readonly after: CheckoutEvidence["after"];
  readonly onRefresh: () => void;
}

/** Runs the worktree's checkout on the host and shows its captures. No page runs on the phone. */
export function TryCheckout(props: TryCheckoutProps) {
  return <Preview key={props.after.id} {...props} />;
}

function Preview({ environmentId, job, after, onRefresh }: TryCheckoutProps) {
  const gt = useGT();
  const ready = useHostReady(environmentId, serverEnvironment.privateFixTry);
  // One at a time: a failed try retires the evidence on the host, so two must never overlap.
  const { run, pending } = useHostAction(environmentId, serverEnvironment.privateFixTry, onRefresh);
  const [open, setOpen] = useState(false);
  const [subtotal, setSubtotal] = useState<CheckoutSubtotal>(5000);
  const [side, setSide] = useState<"before" | "now">("now");
  const [captures, setCaptures] = useState<FixPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const show = async (subtotalCents: CheckoutSubtotal) => {
    if (pending) return;
    setOpen(true);
    setSubtotal(subtotalCents);
    setCaptures(null);
    setFailed(false);
    const answer = await run({
      jobId: job.jobId,
      revision: job.revision,
      afterId: after.id,
      subtotalCents,
    });
    if (!answer) return;
    if (answer._tag === "Success" && answer.value.afterId === after.id) setCaptures(answer.value);
    else setFailed(true);
  };
  if (!ready) return null;
  const visible = open && !failed;
  const labels = { before: gt("Before · recorded"), now: gt("Now · this worktree") };
  return (
    <>
      <Button
        size="inline"
        tone="outline"
        label={
          pending ? gt("Opening checkout…") : visible ? gt("Close preview") : gt("Try checkout")
        }
        loading={pending}
        onPress={() => {
          if (visible) setOpen(false);
          else void show(subtotal);
        }}
      />
      {failed ? (
        <View className="w-full">
          <Notice
            tone="danger"
            message={gt("The live preview is unavailable. Recheck the worktree.")}
          />
        </View>
      ) : null}
      {visible ? (
        <View className="w-full gap-2 rounded-2xl bg-screen p-2">
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={gt("Subtotal")}
            className="flex-row flex-wrap items-center gap-1"
          >
            <Text textRole="caption" className="px-1 font-t3-medium">
              {gt("Subtotal")}
            </Text>
            {after.observations.map(({ subtotalCents }) => {
              const selected = subtotalCents === subtotal;
              return (
                <Pressable
                  key={subtotalCents}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, checked: selected, disabled: pending }}
                  disabled={pending}
                  className={cn(
                    "min-h-[44px] justify-center rounded-full px-3 active:opacity-70 android:min-h-[48px]",
                    selected && "bg-foreground",
                  )}
                  onPress={() => {
                    if (!selected) void show(subtotalCents);
                  }}
                >
                  <Text textRole="label" className={selected ? "text-screen" : undefined}>
                    {usd(subtotalCents)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <SegmentedControl
            size="large"
            options={[
              { value: "before", label: labels.before },
              { value: "now", label: labels.now },
            ]}
            selected={side}
            onSelect={setSide}
          />
          <View
            className="w-full items-center justify-center overflow-hidden rounded-lg"
            style={{ aspectRatio: after.viewport.width / after.viewport.height }}
          >
            {captures ? (
              <Image
                accessible
                accessibilityLabel={labels[side]}
                source={{ uri: `data:image/png;base64,${captures[side]}` }}
                contentFit="contain"
                style={{ width: "100%", height: "100%" }}
                onError={() => setFailed(true)}
              />
            ) : (
              <AppActivityIndicator colorClassName="accent-foreground-muted" />
            )}
          </View>
        </View>
      ) : null}
    </>
  );
}
