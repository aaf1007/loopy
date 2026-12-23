import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { useDebouncedValue, usePaginatedBranches } from "../../state/queries";
import { BranchPickerScreen } from "../threads/NewTaskContextPickerScreens";
import { setReviewBaseRef, useReviewCacheForThread } from "./reviewState";

const SEARCH_DEBOUNCE_MS = 150;

type ReviewBaseBranchScreenProps = StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The reviewed checkout. */
  readonly cwd: string;
}>;

export function ReviewBaseBranchScreen({ route }: ReviewBaseBranchScreenProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, threadId, cwd } = route.params;
  const { baseRef, threadKey } = useReviewCacheForThread({ environmentId, threadId });
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const branches = usePaginatedBranches({
    environmentId,
    cwd,
    query: debouncedQuery,
    includeMatchingRemoteRefs: true,
  });
  const needle = query.trim().toLowerCase();
  const select = (next: string | null) => {
    void Haptics.selectionAsync();
    if (threadKey) setReviewBaseRef(threadKey, next);
    navigation.goBack();
  };

  return (
    <BranchPickerScreen
      title={gt("Base branch")}
      project={{ environmentId, workspaceRoot: cwd }}
      branches={branches.refs.filter(
        (branch) => !branch.current && branch.name.toLowerCase().includes(needle),
      )}
      selectedBranchName={baseRef}
      query={query}
      onQueryChange={setQuery}
      loading={
        query.trim() !== debouncedQuery.trim() || (branches.isPending && branches.data === null)
      }
      error={branches.error}
      refreshing={branches.isFetchingNextPage}
      hasMore={branches.data?.nextCursor != null}
      onRefresh={branches.refresh}
      onLoadMore={branches.loadNext}
      onSelect={(branch) => select(branch.name)}
      automatic={{ onSelect: () => select(null) }}
    />
  );
}
