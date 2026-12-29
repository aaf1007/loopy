import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Actions } from "./proof/CardParts";

export function PlanControls({
  disabled,
  onRevoke,
  children,
}: {
  disabled: boolean;
  onRevoke: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const [confirming, setConfirming] = useState(false);
  if (!confirming)
    return (
      <Actions>
        {children}
        <Button
          tone="danger"
          disabled={disabled}
          label={gt("Revoke")}
          onPress={() => setConfirming(true)}
        />
      </Actions>
    );
  return (
    <>
      <Text textRole="headline" accessibilityLiveRegion="polite">
        {gt("Revoke this plan?")}
      </Text>
      <Text>
        {gt(
          "The latest report will be cleared. Your files stay on this host. To start again, approve a new plan.",
        )}
      </Text>
      <Actions>
        <Button
          tone="outline"
          disabled={disabled}
          label={gt("Cancel")}
          onPress={() => setConfirming(false)}
        />
        <Button
          tone="danger"
          disabled={disabled}
          label={gt("Revoke plan")}
          onPress={() => {
            setConfirming(false);
            onRevoke();
          }}
        />
      </Actions>
    </>
  );
}
