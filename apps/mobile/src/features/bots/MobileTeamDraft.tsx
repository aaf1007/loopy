import type { EnvironmentId, TeamJob } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { CardFrame } from "./proof/CardParts";
import { useHostAction } from "./proof/useHostAction";

export function MobileTeamDraft({
  environmentId,
  id,
  fingerprint,
  draft,
  onRefresh,
}: {
  environmentId: EnvironmentId;
  id: string;
  fingerprint: string;
  draft: NonNullable<TeamJob["replyDraft"]>;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const { mail, revision, discarded } = draft;
  const { run, pending } = useHostAction(
    environmentId,
    serverEnvironment.botsTeamAction,
    onRefresh,
  );
  const [result, setResult] = useState<"failed" | "saved" | null>(null);

  if (mail && mail.state !== "review") {
    return (
      <Text accessibilityLiveRegion="polite" textRole="footnote">
        {mail.state === "unknown"
          ? gt("No confirmation. Check Gmail before trying again.")
          : mail.envelope.operation === "send"
            ? gt("Email sent.")
            : gt("Draft saved in Gmail.")}
      </Text>
    );
  }

  const change = async () => {
    const response = await run({
      action: "reply",
      id,
      fingerprint,
      revision,
      change: { type: discarded ? "restore" : "discard" },
    });
    if (response) setResult(response._tag === "Failure" ? "failed" : "saved");
  };
  return (
    <CardFrame here={false}>
      {discarded ? (
        <Text accessibilityLiveRegion="polite">{gt("Email discarded. Nothing sent.")}</Text>
      ) : (
        <>
          <Text className="font-t3-medium">{mail ? gt("Review email") : gt("Private reply")}</Text>
          {mail && (
            <View className="gap-1">
              <Text>
                {gt("From")} · {mail.envelope.from}
              </Text>
              <Text>
                {gt("To")} · {mail.envelope.to}
              </Text>
              <Text>
                {gt("Subject")} · {mail.envelope.subject}
              </Text>
            </View>
          )}
          <Text selectable>{draft.text}</Text>
        </>
      )}
      <View className="self-start">
        <Button
          tone={discarded ? "outline" : "text"}
          size="inline"
          label={
            discarded
              ? gt("Restore draft")
              : mail?.envelope.operation === "send"
                ? gt("Don’t send")
                : gt("Discard draft")
          }
          loading={pending}
          disabled={result === "saved"}
          onPress={() => void change()}
        />
      </View>
      {result === "failed" && (
        <Text accessibilityRole="alert">
          {gt("This request changed or is no longer available. Review the current result.")}
        </Text>
      )}
    </CardFrame>
  );
}
