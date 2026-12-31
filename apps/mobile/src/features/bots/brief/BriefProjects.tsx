import type { ProjectId } from "@t3tools/contracts";
import { View } from "react-native";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { AppText as Text } from "../../../components/ui/AppText";

export type BriefProject = { id: ProjectId; title: string; workspaceRoot: string };

export function BriefProjects({
  label,
  projects,
  projectIds,
  disabled,
  onChange,
}: {
  label: string;
  projects: readonly BriefProject[];
  projectIds: readonly ProjectId[];
  disabled: boolean;
  onChange: (ids: readonly ProjectId[]) => void;
}) {
  if (!projects.length) return null;
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { title } of projects) {
    if (seen.has(title)) repeated.add(title);
    seen.add(title);
  }
  return (
    <View className="gap-2">
      <Text className="font-t3-medium">{label}</Text>
      <View className="overflow-hidden rounded-2xl">
        {projects.map(({ id, title, workspaceRoot }) => {
          const checked = projectIds.includes(id);
          return (
            <SelectionRow
              key={id}
              role="checkbox"
              title={title}
              {...(repeated.has(title) && { subtitle: workspaceRoot, wrapSubtitle: true })}
              selected={checked}
              disabled={disabled || (!checked && projectIds.length >= 12)}
              onPress={() =>
                onChange(checked ? projectIds.filter((p) => p !== id) : [...projectIds, id])
              }
            />
          );
        })}
      </View>
    </View>
  );
}
