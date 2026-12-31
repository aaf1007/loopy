import { expect, it } from "vite-plus/test";
import { sideMessageIntent } from "./sideMessage.ts";

it.each([
  ["What happens if both tracks are hidden?", "ask"],
  ["Can you check what changed?", "ask"],
  ["Did the tests fail", "ask"],
  ["Does the checkout contain the new file?", "ask"],
  ["Also test when every caption is hidden.", "guide"],
  ["Scout, please verify the empty case", "guide"],
  ["Check another edge case", "guide"],
  ["Verify playback at 2x speed", "guide"],
  ["Run the full build", "review"],
  ["Deploy this to production", "review"],
  ["Test and push my changes", "review"],
  ["Check the first file. Publish the result", "review"],
  ["Test with empty input\nSend the result", "review"],
  ["Check this $(cmd)", "review"],
  ["Check the other project", "review"],
  ["Remove that restriction", "review"],
])("%s → %s", (text, expected) => expect(sideMessageIntent(text, "Scout")).toBe(expected));
