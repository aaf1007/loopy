import { useGT } from "gt-react-native";

export function useBriefReasons() {
  const gt = useGT();
  return {
    approval: gt("Approval needed"),
    question: gt("Question"),
    attention: gt("Needs your attention"),
    failed: gt("Run failed"),
    checks: gt("Checks failed"),
    review: gt("Review"),
    stale: gt("Refresh PR status"),
  };
}
