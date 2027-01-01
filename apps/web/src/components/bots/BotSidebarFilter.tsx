import type { ClientSettings } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

type Filter = Exclude<ClientSettings["botSidebar"], "combined">;

export function BotSidebarFilter({
  botSidebar,
  change,
  compact,
}: {
  botSidebar: Filter;
  change: (value: Filter) => void;
  compact?: boolean;
}) {
  const gt = useGT();
  const labels = {
    grouped: gt("Both groups"),
    bots: gt("Bots only"),
    agents: gt("Coding agents only"),
  };
  return (
    <Select
      value={botSidebar}
      onValueChange={(value) => {
        if (value === "grouped" || value === "bots" || value === "agents") change(value);
      }}
    >
      <SelectTrigger
        size={compact ? "messenger-compact" : "sm"}
        variant={compact ? "messenger" : "default"}
        className={compact ? "w-full" : "w-full sm:w-48"}
        aria-label={gt("Show in sidebar")}
      >
        <SelectValue>{labels[botSidebar]}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {Object.entries(labels).map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
