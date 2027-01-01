import { attentionFor, type HomeJobStatus } from "@t3tools/client-runtime/bot-jobs";
import type {
  ApprovalDevice,
  BotWriteResult,
  EnvironmentId,
  FixOrigin,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { MobileBotBadge } from "../../threads/MobileBots";

export function ApprovalReceipt({ device }: { device: ApprovalDevice | undefined }) {
  const gt = useGT();
  if (!device) return null;
  return (
    <Text textRole="footnote" accessibilityLiveRegion="polite" className="text-foreground-muted">
      {device === "desktop"
        ? gt("Approved on desktop")
        : device === "mobile"
          ? gt("Approved on mobile")
          : gt("Approved on tablet")}
    </Text>
  );
}

/** A reply-shaped card in the original chat. The worker's own thread shows the same content flat. */
export function CardFrame(props: { readonly here: boolean; readonly children: ReactNode }) {
  return (
    <View
      className={cn(
        "w-full min-w-0 gap-2",
        !props.here && "max-w-[390px] self-start rounded-[20px] bg-grouped-card p-3.5",
      )}
    >
      {props.children}
    </View>
  );
}

export function CardStatus({
  status,
  children,
}: {
  readonly status: HomeJobStatus | null;
  readonly children: ReactNode;
}) {
  const passed =
    status === "filePassed" ||
    (status !== null && typeof status === "object" && "passed" in status);
  const warning = attentionFor(status ?? undefined);
  return (
    <View className="flex-row items-center gap-1.5">
      {passed || warning ? (
        <SymbolView
          name={passed ? "checkmark.circle" : "exclamationmark.triangle"}
          size={16}
          tintColorClassName={
            passed ? "accent-adaptive-emerald-600-400" : "accent-warning-foreground"
          }
        />
      ) : null}
      <Text
        accessibilityLiveRegion="polite"
        className={cn(
          "min-w-0 shrink font-t3-medium",
          passed && "text-adaptive-emerald-600-400",
          warning && "text-warning-foreground",
        )}
      >
        {children}
      </Text>
    </View>
  );
}

export function WorkerHeading(props: {
  readonly environmentId: EnvironmentId;
  readonly worker: BotWriteResult | null;
  readonly name: string | null;
  readonly projectTitle: string;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <View className="min-w-0 flex-row items-center gap-2">
      {props.worker ? (
        <MobileBotBadge environmentId={props.environmentId} id={props.worker.id} size={23} />
      ) : null}
      <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
        <Text className="font-t3-medium">{props.name ?? props.projectTitle}</Text>
        {` · ${props.name ? props.projectTitle : gt("No bot")}`}
      </Text>
      {props.children}
    </View>
  );
}

export function Actions(props: { readonly children: ReactNode }) {
  return <View className="flex-row flex-wrap items-center gap-2">{props.children}</View>;
}

/** Opens the worker from the original chat, or returns there from the worker. */
export function WorkerLink(props: {
  readonly here: boolean;
  readonly origin: FixOrigin;
  readonly worker: ThreadId | null;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onReturn: () => void;
  readonly homeName?: string | undefined;
  readonly openTone?: "contrast" | "outline";
}) {
  const gt = useGT();
  const { here, origin, worker } = props;
  if (here) {
    const label =
      origin.kind === "home" && props.homeName
        ? gt("Back to {name}", { name: props.homeName })
        : origin.kind === "draft"
          ? gt("Back to draft")
          : origin.kind === "thread" && origin.leadRevision
            ? gt("Back to Lead")
            : gt("Back to chat");
    return (
      <Button
        label={label}
        tone="outline"
        size="inline"
        icon="arrow.left"
        onPress={props.onReturn}
      />
    );
  }
  if (!worker) return null;
  return (
    <Button
      label={gt("Open in Code")}
      size="inline"
      tone={props.openTone ?? "contrast"}
      onPress={() => props.onOpenThread(worker)}
    />
  );
}

export function Disclosure(props: {
  readonly label: string;
  readonly children: ReactNode;
  readonly onClose?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const expanded = !!props.onClose || open;
  return (
    <View className="min-w-0">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityState={{ expanded }}
        className="min-h-[44px] flex-row items-center gap-1.5 self-start active:opacity-70 android:min-h-[48px]"
        onPress={props.onClose ?? (() => setOpen(!open))}
      >
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
        <Text textRole="label">{props.label}</Text>
      </Pressable>
      {expanded ? <View className="gap-1 pb-1">{props.children}</View> : null}
    </View>
  );
}

export function Code(props: { readonly children: ReactNode }) {
  return (
    <Text selectable textRole="caption" className="font-mono">
      {props.children}
    </Text>
  );
}

export function HostUnavailable() {
  const gt = useGT();
  return (
    <Text textRole="footnote" accessibilityLiveRegion="polite" className="text-foreground-muted">
      {gt("Reconnect to this host to check the request.")}
    </Text>
  );
}
