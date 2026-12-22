import {
  threadIssueKeyOf,
  type EnvironmentId,
  type ThreadId,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useEnvironmentServerConfig } from "../../state/entities";
import { issueEnvironment } from "../../state/issues";
import { useEnvironmentQuery } from "../../state/query";
import type { IssueParams } from "./issueParams";
import { issueStatus } from "./issuePresentation";
import { useThreadIssueLinking } from "./useThreadIssueLinking";

function LinkedIssueRow(props: {
  readonly environmentId: EnvironmentId;
  readonly link: ThreadIssueLink;
  /** Null while this environment cannot read issues; the row then opens the tracker. */
  readonly onOpen: ((params: IssueParams) => void) | null;
  readonly onUnlink: (() => void) | null;
}) {
  const gt = useGT();
  const { environmentId, link, onOpen } = props;
  const { projectId, tracker, host, scope, key } = link;
  // The link keeps the title from when it was made; the tracker has the current one and the state.
  const detail = useEnvironmentQuery(
    onOpen === null
      ? null
      : issueEnvironment.detail({
          environmentId,
          input: { projectId, tracker, host, scope, key },
        }),
  ).data;
  const status = detail === null ? null : issueStatus(detail.state);
  return (
    <Menu
      shouldOpenOnLongPress
      title={link.displayKey}
      actions={[
        { id: "copy", title: gt("Copy link"), image: "link" },
        { id: "browser", title: gt("Open in browser"), image: "safari" },
        ...(props.onUnlink
          ? [
              {
                id: "unlink",
                title: gt("Unlink from thread"),
                image: "xmark",
                attributes: { destructive: true },
              },
            ]
          : []),
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy") copyTextWithHaptic(link.url, { target: "issue link" });
        else if (nativeEvent.event === "browser") void tryOpenExternalUrl(link.url);
        else if (nativeEvent.event === "unlink") props.onUnlink?.();
      }}
    >
      <ListRow
        icon={status?.icon ?? "git.issue"}
        label={detail?.title ?? link.title}
        description={[link.displayKey, link.scope, status?.label].filter(Boolean).join(" · ")}
        onPress={() => {
          if (onOpen === null) void tryOpenExternalUrl(link.url);
          else onOpen({ environmentId, projectId, tracker, host, scope, issueKey: key });
        }}
      />
    </Menu>
  );
}

/** The issues a thread is linked to; nothing while there are none. */
export function LinkedIssuesSection(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly links: ReadonlyArray<ThreadIssueLink>;
  readonly onOpen: (params: IssueParams) => void;
}) {
  const gt = useGT();
  const { environmentId, threadId, links } = props;
  const { canLink, pending, setLinked } = useThreadIssueLinking(environmentId);
  const readsIssues =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.issues === true;
  if (links.length === 0) return null;
  return (
    <ListSection title={gt("Linked issues")}>
      {links.map((link) => (
        <LinkedIssueRow
          key={threadIssueKeyOf(link)}
          environmentId={environmentId}
          link={link}
          onOpen={readsIssues ? props.onOpen : null}
          onUnlink={canLink && !pending ? () => void setLinked(threadId, link, false) : null}
        />
      ))}
    </ListSection>
  );
}
