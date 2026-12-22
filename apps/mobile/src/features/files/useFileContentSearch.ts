import {
  PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH,
  type EnvironmentId,
  type ProjectSearchContentsInput,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { projectContentSearch } from "../../state/projects";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { buildFileContentRows, type FileContentRow } from "./fileContentRows";

const DEBOUNCE_MS = 200;
const MATCH_LIMIT = 500;
const NO_ROWS: ReadonlyArray<FileContentRow> = [];

export type FileContentSearchOptions = Pick<
  ProjectSearchContentsInput,
  "caseSensitive" | "wholeWord" | "useRegex"
>;

export function useFileContentSearch(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  /** Searched as typed: spaces matter in code. */
  readonly query: string;
  readonly options: FileContentSearchOptions;
}) {
  const gt = useGT();
  const query = useDebouncedValue(input.query, DEBOUNCE_MS);
  const tooLong = input.query.length > PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH;
  const search = useEnvironmentQuery(
    query.trim().length === 0 || query.length > PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH
      ? null
      : projectContentSearch({
          environmentId: input.environmentId,
          input: { cwd: input.cwd, query, limit: MATCH_LIMIT, ...input.options },
        }),
  );
  return {
    rows: search.data === null || tooLong ? NO_ROWS : buildFileContentRows(search.data.matches),
    truncated: search.data?.truncated ?? false,
    isPending: !tooLong && (search.isPending || query !== input.query),
    error: tooLong
      ? gt("Search is limited to {count} characters.", {
          count: PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH,
        })
      : input.options.useRegex && search.data?.regexFallbackError !== undefined
        ? gt("Invalid regular expression")
        : search.error,
    refresh: search.refresh,
  };
}
