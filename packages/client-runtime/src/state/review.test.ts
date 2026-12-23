import { expect, it } from "@effect/vitest";
import {
  ComposerContextId,
  EnvironmentId,
  RunId,
  type SentReviewComment,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

import { EnvironmentRegistry } from "../connection/registry.ts";
import { createReviewEnvironmentAtoms } from "./review.ts";

vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({
    sessionStateAtom: () => Atom.make(AsyncResult.initial()),
    initialConfigValueAtom: configs,
  }),
}));
const configs = Atom.family((_id: EnvironmentId) => Atom.make<unknown>(null));

const environmentId = EnvironmentId.make("environment");
const comment: SentReviewComment = {
  record: {
    version: 1,
    contextId: ComposerContextId.make("comment"),
    label: "app.ts +2",
    kind: "review-comment",
    sectionId: "unstaged",
    sectionTitle: "Uncommitted",
    filePath: "app.ts",
    startIndex: 1,
    endIndex: 1,
    rangeLabel: "+2",
    text: "Why?",
    diff: "@@ -0,0 +2,1 @@\n+two",
  },
  runId: RunId.make("run"),
  runFinished: true,
  resolved: false,
};

it.effect.each([
  { name: "older servers", sentReviewComments: undefined, subscriptions: 0, shown: [] },
  { name: "current servers", sentReviewComments: true, subscriptions: 1, shown: [comment] },
])(
  "asks only servers that track sent comments: $name",
  ({ sentReviewComments, subscriptions, shown }) =>
    Effect.gen(function* () {
      let subscribed = 0;
      const atoms = createReviewEnvironmentAtoms(
        Atom.runtime(
          Layer.succeed(EnvironmentRegistry, {
            followStream: () => {
              subscribed++;
              return Stream.concat(Stream.succeed([comment]), Stream.never);
            },
          } as unknown as EnvironmentRegistry["Service"]),
        ),
      );
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      registry.set(configs(environmentId) as Atom.Writable<unknown>, {
        environment: { capabilities: { sentReviewComments } },
      });
      const sent = atoms.sentComments({
        environmentId,
        input: { threadId: ThreadId.make("thread") },
      });
      registry.mount(sent);
      yield* Effect.promise(() => vi.waitFor(() => expect(registry.get(sent)).toEqual(shown)));
      expect(subscribed).toBe(subscriptions);
    }),
);
