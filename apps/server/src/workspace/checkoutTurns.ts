import type { OrchestrationV2AppThread, ThreadId } from "@t3tools/contracts";
import type { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

type CheckoutThread = Pick<OrchestrationV2AppThread, "id" | "lineage">;

export function makeCheckoutTurns(fileSystem: FileSystem.FileSystem, path: Path.Path) {
  // A linked worktree has a .git file, a primary checkout a directory. Never
  // follow the file to the common repository: that would serialize all branches.
  const checkoutRoot = Effect.fnUntraced(function* (cwd: string) {
    let directory = yield* fileSystem
      .realPath(cwd)
      .pipe(Effect.orElseSucceed(() => path.resolve(cwd)));
    for (;;) {
      if (
        yield* fileSystem
          .exists(path.join(directory, ".git"))
          .pipe(Effect.orElseSucceed(() => true))
      ) {
        return directory;
      }
      const parent = path.dirname(directory);
      if (parent === directory) return null;
      directory = parent;
    }
  });

  const active = new Set<{
    readonly roots: Set<string>;
    readonly threadId: ThreadId;
    readonly ownerId: ThreadId;
  }>();
  // A fork has the same lineage root as the original chat but is independent.
  // Side chats and delegates share their parent's task.
  const ownerOf = ({ id, lineage }: CheckoutThread) => {
    if (
      !lineage.parentThreadId ||
      (lineage.relationshipToParent !== "subagent" && !lineage.sideChat)
    )
      return id;
    for (const other of active) {
      if (other.threadId === lineage.parentThreadId) return other.ownerId;
    }
    return lineage.parentThreadId;
  };

  return Effect.fn("checkoutTurns.reserve")(function* (
    thread: CheckoutThread,
    policy: Pick<ProviderAdapterV2RuntimePolicy, "cwd" | "workspace">,
  ) {
    const folders = policy.workspace?.folders.filter((folder) => folder.isGitRepository) ?? [];
    const paths = [...(policy.cwd ? [policy.cwd] : []), ...folders.map((folder) => folder.path)];
    const roots = new Set(
      (yield* Effect.forEach(paths, checkoutRoot)).filter((root) => root !== null),
    );
    if (roots.size === 0) return { retain: Effect.succeed(Effect.void) };
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const ownerId = ownerOf(thread);
        for (const other of active) {
          if (other.ownerId === ownerId || other.threadId === thread.id) continue;
          for (const root of roots) if (other.roots.has(root)) return null;
        }
        // Startup returns when the provider accepts. Its event consumer keeps a
        // separate claim until the turn and its native children finish.
        const hold = () => {
          const claim = { roots, threadId: thread.id, ownerId };
          active.add(claim);
          return Effect.sync(() => {
            active.delete(claim);
          });
        };
        return { release: hold(), retain: Effect.sync(hold) };
      }),
      (claim) => claim?.release ?? Effect.void,
    );
  });
}
