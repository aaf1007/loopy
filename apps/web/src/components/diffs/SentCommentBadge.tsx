import { useGT } from "gt-react";

import { Badge } from "~/components/ui/badge";
import type { SentReviewCommentProgress } from "~/sentReviewComments";

export function SentCommentBadge({ progress }: { progress: SentReviewCommentProgress }) {
  const gt = useGT();
  switch (progress) {
    case "sent":
      return (
        <Badge variant="secondary" size="sm">
          {gt("Sent", { $context: "status of a review comment" })}
        </Badge>
      );
    case "open":
      return (
        <Badge variant="info" size="sm">
          {gt("Sent, still open")}
        </Badge>
      );
    case "possibly-addressed":
      return (
        <Badge variant="warning" size="sm">
          {gt("Sent, possibly addressed")}
        </Badge>
      );
    case "outside":
      return (
        <Badge variant="secondary" size="sm">
          {gt("Sent, not in this diff")}
        </Badge>
      );
    case "resolved":
      return null;
  }
}
