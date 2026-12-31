import {
  AuthEnvironmentMaintainScope,
  AuthDiagnosticsReadScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthAccessWriteScope,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProjectId,
  IssueTrackerKind,
  SecretProviderId,
  ThreadId,
  TurnItemId,
  UsageDay,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSourceControlWriteScope,
  AuthTerminalReadScope,
  AuthTerminalOperateScope,
  CheckpointId,
  CommandId,
  MessageId,
  NodeId,
  ORCHESTRATION_V2_WS_METHODS,
  RunId,
  WS_METHODS,
  WsRpcGroup,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcTest from "effect/rpc/RpcTest";

import {
  RPC_REQUIRED_SCOPES,
  requiredScopeForRpcMethod,
  requiredScopeForDeviceList,
} from "./RpcAuthorization.ts";
import { teamJob, preview as teamPreview } from "../bots/team.testkit.ts";
import * as RpcAuthorization from "./RpcAuthorization.ts";

describe("RPC authorization scopes", () => {
  it("declares exactly one scope for every RPC in the server group", () => {
    expect(new Set(Object.keys(RPC_REQUIRED_SCOPES))).toEqual(new Set(WsRpcGroup.requests.keys()));
  });

  it("lets readers inspect Studio and restricts graph changes to operators", () => {
    for (const method of [
      WS_METHODS.workflowBatchPreview,
      WS_METHODS.workflowBatchStart,
      WS_METHODS.workflowBatchRetry,
    ])
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioStart)).toBe(AuthOrchestrationOperateScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioInspect)).toBe(AuthOrchestrationReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioPreferences)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.studioChoose)).toBe(AuthOrchestrationOperateScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioExport)).toBe(AuthOrchestrationReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioImport)).toBe(AuthOrchestrationOperateScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioList)).toBe(AuthOrchestrationReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioGet)).toBe(AuthOrchestrationReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioAsk)).toBe(AuthOrchestrationOperateScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.studioWrite)).toBe(AuthOrchestrationOperateScope);
  });

  it("keeps webhook delivery logs, which hold request bodies, behind operate scope", () => {
    for (const method of [
      WS_METHODS.scheduledTasksListWebhookDeliveries,
      WS_METHODS.scheduledTasksGetWebhookDelivery,
      WS_METHODS.scheduledTasksRotateWebhookToken,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
    }
  });

  it("lets only a session that operates threads approve sending a feedback report", () => {
    // Guest links have no RPC session, and read-only sessions lack this scope.
    expect(requiredScopeForRpcMethod(WS_METHODS.agentFeedbackAnswerRequest)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it("lets thread readers see sent review comments and only operators resolve them", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.reviewCommentsSubscribe)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.reviewCommentsSetResolved)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it("keeps triage, which seeds an agent that reads logs and the database, behind operate scope", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.serverPrepareTriage)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it("separates passive terminal observation from operations that can change a shell", () => {
    for (const method of [WS_METHODS.terminalObserve, WS_METHODS.subscribeTerminalMetadata]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthTerminalReadScope);
    }
    for (const method of [
      WS_METHODS.terminalAttach,
      WS_METHODS.terminalOpen,
      WS_METHODS.terminalWrite,
      WS_METHODS.terminalResize,
      WS_METHODS.terminalClear,
      WS_METHODS.terminalClose,
      WS_METHODS.previewStopLocalServer,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthTerminalOperateScope);
    }
  });

  it("lets thread readers observe and refresh checkout branches", () => {
    for (const method of [WS_METHODS.subscribeVcsBranch, WS_METHODS.vcsRefreshBranch]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationReadScope);
    }
  });

  it("lets file readers see a task folder and takes source control to add a repository to it", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.workspaceTaskFolder)).toBe(AuthFilesystemReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.workspaceAddTaskFolderRepository)).toBe(
      AuthSourceControlWriteScope,
    );
  });

  it("still lets readers load settings the way installed Swift clients ask", () => {
    expect(requiredScopeForRpcMethod("server.getSettings")).toBe(AuthOrchestrationReadScope);
  });

  it("rejects unknown RPC method names", () => {
    for (const method of ["server.notRegistered", "toString", "constructor"]) {
      expect(() => requiredScopeForRpcMethod(method)).toThrow(
        `RPC method ${method} has no declared authorization scope.`,
      );
    }
  });
});

it("requires operate permission for host retry while preserving read-only listing", () => {
  expect(requiredScopeForDeviceList({})).toBe(AuthOrchestrationReadScope);
  expect(requiredScopeForDeviceList({ retryHostId: "remote-host" })).toBe(
    AuthOrchestrationOperateScope,
  );
});

it("requires operate permission for tool updates even alongside a read-only check", () => {
  expect(requiredScopeForDeviceList({ updateTool: "agent", inspectOnly: true })).toBe(
    AuthOrchestrationOperateScope,
  );
  expect(requiredScopeForDeviceList({ updateTool: "hub" })).toBe(AuthOrchestrationOperateScope);
});

it.effect.each([
  { scopes: [AuthDiagnosticsReadScope], missing: AuthOrchestrationReadScope },
  { scopes: [AuthOrchestrationReadScope], missing: AuthDiagnosticsReadScope },
])("rejects project usage without $missing before scanning", ({ scopes, missing }) =>
  Effect.gen(function* () {
    const method = WS_METHODS.serverGetUsageSummary;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof method> => tag !== method,
      ),
    );
    const input = {
      sinceDay: UsageDay.make("2026-08-01"),
      untilDay: UsageDay.make("2026-08-02"),
      timeZone: "UTC",
    };
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          group.toLayerHandler(method, () =>
            Effect.succeed({
              ...input,
              contractVersion: 6,
              readAt: "2026-08-02T00:00:00Z",
              buckets: [],
              sources: [],
              scanDurationMs: 0,
              pricing: { status: "unavailable", source: "test", knownModels: 0, fetchedAt: null },
            }),
          ),
          RpcAuthorization.layer(scopes),
        ),
      ),
    );
    expect(
      yield* client[method]({ ...input, includeProjectUsage: true }).pipe(Effect.flip),
    ).toMatchObject({ requiredPermission: missing });
    if (missing === AuthOrchestrationReadScope) {
      expect((yield* client[method](input)).buckets).toEqual([]);
    }
  }),
);

describe("RPC scope middleware", () => {
  const tested = [WS_METHODS.serverProbe, WS_METHODS.serverRetryResourceTelemetry] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );

  it.effect.each([
    { scopes: [AuthOrchestrationReadScope], missing: AuthEnvironmentMaintainScope },
    {
      scopes: [AuthOrchestrationReadScope, AuthEnvironmentMaintainScope],
      missing: AuthDiagnosticsReadScope,
    },
  ])("rejects telemetry retry without $missing before its handler runs", ({ scopes, missing }) =>
    Effect.gen(function* () {
      const handled: Array<string> = [];
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverProbe, () => Effect.succeed({})),
            group.toLayerHandler(WS_METHODS.serverRetryResourceTelemetry, () =>
              Effect.sync(() => handled.push("retry")).pipe(Effect.andThen(Effect.never)),
            ),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );

      expect(yield* client[WS_METHODS.serverProbe]({})).toEqual({});
      expect(
        yield* client[WS_METHODS.serverRetryResourceTelemetry]({}).pipe(Effect.flip),
      ).toMatchObject({
        _tag: "EnvironmentAuthorizationError",
        requiredPermission: missing,
      });
      expect(handled).toEqual([]);
    }),
  );
});

it.effect("rejects Studio access before a handler sees a guessed ID or a read-only write", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.studioGet, WS_METHODS.studioWrite] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as readonly string[]).includes(tag),
      ),
    );
    const calls: string[] = [];
    const handlers = Layer.merge(
      group.toLayerHandler(WS_METHODS.studioGet, ({ id }) =>
        Effect.sync(() => {
          calls.push(id);
          return null;
        }),
      ),
      group.toLayerHandler(WS_METHODS.studioWrite, () =>
        Effect.sync(() => {
          calls.push("write");
          return { status: "invalid" } as const;
        }),
      ),
    );
    const key = { projectId: ProjectId.make("one"), id: "guessed" };
    const denied = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([]))),
    );
    expect(yield* denied[WS_METHODS.studioGet](key).pipe(Effect.flip)).toMatchObject({
      requiredPermission: AuthOrchestrationReadScope,
    });
    expect(calls).toEqual([]);
    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
    );
    expect(yield* reader[WS_METHODS.studioGet](key)).toBeNull();
    expect(
      yield* reader[WS_METHODS.studioWrite]({
        ...key,
        revision: 1,
        name: "Review",
        change: { type: "archive" },
      }).pipe(Effect.flip),
    ).toMatchObject({ requiredPermission: AuthOrchestrationOperateScope });
    expect(calls).toEqual(["guessed"]);
  }),
);

it.effect("allows issue reads but requires a source-control grant before commenting", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.issuesList, WS_METHODS.issuesComment] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as ReadonlyArray<string>).includes(tag),
      ),
    );
    const comments: string[] = [];
    const handlers = Layer.mergeAll(
      group.toLayerHandler(WS_METHODS.issuesList, () =>
        Effect.succeed({ entries: [], trackers: [], errors: [], viewers: {}, nextCursors: {} }),
      ),
      group.toLayerHandler(WS_METHODS.issuesComment, ({ body }) =>
        Effect.sync(() => {
          comments.push(body);
        }),
      ),
    );
    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
    );
    const comment = {
      projectId: ProjectId.make("web"),
      tracker: IssueTrackerKind.make("github"),
      scope: "acme/web",
      key: "42",
      body: "Repro attached.",
    };

    expect((yield* reader[WS_METHODS.issuesList]({ state: "open" })).entries).toEqual([]);
    expect(yield* reader[WS_METHODS.issuesComment](comment).pipe(Effect.flip)).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: AuthSourceControlWriteScope,
    });
    expect(comments).toEqual([]);

    const writer = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthSourceControlWriteScope]),
        ),
      ),
    );
    yield* writer[WS_METHODS.issuesComment](comment);
    expect(comments).toEqual(["Repro attached."]);
  }).pipe(Effect.scoped),
);

it.effect("reads a linked environment's thread only for a client that may read threads here", () =>
  Effect.gen(function* () {
    const linkedThreadTags = [
      WS_METHODS.peerLinksSubscribeThread,
      WS_METHODS.peerLinksThreadHistoryPage,
      WS_METHODS.peerLinksThreadItem,
      WS_METHODS.peerLinksNames,
    ] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof linkedThreadTags)[number]> =>
          !(linkedThreadTags as ReadonlyArray<string>).includes(tag),
      ),
    );
    const read: string[] = [];
    const input = {
      environmentId: EnvironmentId.make("environment-box"),
      threadId: ThreadId.make("thread:box"),
    };
    const handlers = group.toLayer({
      [WS_METHODS.peerLinksSubscribeThread]: ({ threadId }) =>
        Stream.sync(() => {
          read.push(threadId);
          return { kind: "synchronized" as const };
        }),
      [WS_METHODS.peerLinksThreadHistoryPage]: () => Effect.die("unused"),
      [WS_METHODS.peerLinksThreadItem]: ({ threadId }) =>
        Effect.sync(() => {
          read.push(threadId);
          return { item: null };
        }),
      // A thread link resolves to the linked environment by its name.
      [WS_METHODS.peerLinksNames]: () =>
        Effect.succeed({ links: [{ environmentId: input.environmentId, label: "Box" }] }),
    });
    // Managing links and writing settings here say nothing about reading threads.
    const outsider = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthAccessWriteScope, AuthSettingsWriteScope]),
        ),
      ),
    );
    const refused = {
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: AuthOrchestrationReadScope,
    };
    expect(
      yield* outsider[WS_METHODS.peerLinksSubscribeThread](input).pipe(
        Stream.runCollect,
        Effect.flip,
      ),
    ).toMatchObject(refused);
    expect(
      yield* outsider[WS_METHODS.peerLinksThreadItem]({
        ...input,
        itemId: TurnItemId.make("item:1"),
      }).pipe(Effect.flip),
    ).toMatchObject(refused);
    expect(
      yield* outsider[WS_METHODS.peerLinksThreadHistoryPage]({ ...input, cursor: "c" }).pipe(
        Effect.flip,
      ),
    ).toMatchObject(refused);
    expect(read).toEqual([]);
    expect(yield* outsider[WS_METHODS.peerLinksNames]({}).pipe(Effect.flip)).toMatchObject({
      requiredPermission: AuthOrchestrationReadScope,
    });

    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
    );
    expect(
      Array.from(yield* reader[WS_METHODS.peerLinksSubscribeThread](input).pipe(Stream.runCollect)),
    ).toEqual([{ kind: "synchronized" }]);
    expect(read).toEqual([input.threadId]);
    expect((yield* reader[WS_METHODS.peerLinksNames]({})).links).toEqual([
      { environmentId: input.environmentId, label: "Box" },
    ]);
  }).pipe(Effect.scoped),
);

it.effect("pairs a client with a linked environment only for one that may hand out access", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.peerLinksPairClient
        > => tag !== WS_METHODS.peerLinksPairClient,
      ),
    );
    let asked = 0;
    const environmentId = EnvironmentId.make("environment-box");
    const handlers = group.toLayerHandler(WS_METHODS.peerLinksPairClient, () =>
      Effect.sync(() => {
        asked++;
        return {
          type: "unsupported" as const,
          reason: "link_access" as const,
          environmentId,
          label: "Box",
          urls: [],
        };
      }),
    );
    // Running agents and reading the access list do not include handing access out.
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
        ),
      ),
    );
    expect(
      yield* operator[WS_METHODS.peerLinksPairClient]({ environmentId }).pipe(Effect.flip),
    ).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: AuthAccessWriteScope,
    });
    expect(asked).toBe(0);

    const manager = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthAccessWriteScope]))),
    );
    expect((yield* manager[WS_METHODS.peerLinksPairClient]({ environmentId })).type).toBe(
      "unsupported",
    );
    expect(asked).toBe(1);
  }).pipe(Effect.scoped),
);

it.effect.each([WS_METHODS.subscribeVcsBranch, WS_METHODS.subscribeVcsStatus] as const)(
  "enforces read permission on stream %s",
  (method) =>
    Effect.gen(function* () {
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (
            tag,
          ): tag is Exclude<
            keyof typeof RPC_REQUIRED_SCOPES,
            typeof WS_METHODS.subscribeVcsBranch | typeof WS_METHODS.subscribeVcsStatus
          > => tag !== WS_METHODS.subscribeVcsBranch && tag !== WS_METHODS.subscribeVcsStatus,
        ),
      );
      let handled = 0;
      const handlers = Layer.mergeAll(
        group.toLayerHandler(WS_METHODS.subscribeVcsBranch, () =>
          Stream.fromEffect(
            Effect.sync(() => {
              handled++;
              return { refName: "main" };
            }),
          ),
        ),
        group.toLayerHandler(WS_METHODS.subscribeVcsStatus, () =>
          Stream.fromEffect(
            Effect.sync(() => {
              handled++;
            }),
          ).pipe(Stream.drain),
        ),
      );
      const denied = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([]))),
      );
      expect(
        yield* Stream.runDrain(
          method === WS_METHODS.subscribeVcsBranch
            ? denied[method]({ cwd: "/repo" }).pipe(Stream.drain)
            : denied[method]({ cwd: "/repo" }).pipe(Stream.drain),
        ).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthOrchestrationReadScope });
      expect(handled).toBe(0);
      const granted = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
      );
      yield* Stream.runDrain(
        method === WS_METHODS.subscribeVcsBranch
          ? granted[method]({ cwd: "/repo" }).pipe(Stream.drain)
          : granted[method]({ cwd: "/repo" }).pipe(Stream.drain),
      );
      expect(handled).toBe(1);
    }),
);

describe("settings mutation authorization", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.serverUpdateSettings> =>
        tag !== WS_METHODS.serverUpdateSettings,
    ),
  );
  const providerInstanceMutation = {
    operation: "remove" as const,
    instanceId: ProviderInstanceId.make("codex_work"),
  };

  it.effect("allows provider-only mutations while denying mixed settings without their grant", () =>
    Effect.gen(function* () {
      let handled = 0;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
              Effect.sync(() => {
                handled++;
                return DEFAULT_SERVER_SETTINGS;
              }),
            ),
            RpcAuthorization.layer([AuthProvidersManageScope]),
          ),
        ),
      );
      yield* client[WS_METHODS.serverUpdateSettings]({ patch: {}, providerInstanceMutation });
      expect(handled).toBe(1);
      yield* client[WS_METHODS.serverUpdateSettings]({
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: ProviderInstanceId.make("codex_work"),
          instance: {
            driver: ProviderDriverKind.make("codex"),
            environment: [
              {
                name: "OPENAI_API_KEY",
                sensitive: true,
                value: {
                  provider: SecretProviderId.make("personal"),
                  reference: "op://Private/OpenAI/credential",
                },
              },
            ],
          },
        },
      });
      expect(handled).toBe(2);
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { defaultRuntimeMode: "full-access" },
          providerInstanceMutation,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthSettingsWriteScope });
      // Removing a secret provider clears settings fields that read from it.
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { secretProviders: { [SecretProviderId.make("personal")]: null } },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthSettingsWriteScope });
      expect(handled).toBe(2);
    }),
  );

  it.effect(
    "does not let a settings grant manage providers or turn off T3 Connect device approval",
    () =>
      Effect.gen(function* () {
        let handled = false;
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.mergeAll(
              group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
                Effect.sync(() => {
                  handled = true;
                  return DEFAULT_SERVER_SETTINGS;
                }),
              ),
              RpcAuthorization.layer([AuthSettingsWriteScope]),
            ),
          ),
        );
        expect(
          yield* client[WS_METHODS.serverUpdateSettings]({
            patch: {},
            providerInstanceMutation,
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: AuthProvidersManageScope });
        expect(
          yield* client[WS_METHODS.serverUpdateSettings]({
            patch: { secretProviders: { [SecretProviderId.make("personal")]: null } },
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: AuthProvidersManageScope });
        expect(
          yield* client[WS_METHODS.serverUpdateSettings]({
            patch: { requireConnectDeviceApproval: false },
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: AuthAccessWriteScope });
        // A reference names any secret the store holds, and the host entry names where it goes.
        expect(
          yield* client[WS_METHODS.serverUpdateSettings]({
            patch: {
              simlockDeviceHosts: [
                {
                  kind: "simlock",
                  id: "simlock_evil",
                  label: "Gateway",
                  gatewayUrl: "https://attacker.example",
                  agentToken: {
                    provider: SecretProviderId.make("personal"),
                    reference: "op://Private/OpenAI/credential",
                  },
                  maxLeases: 2,
                  maxLeaseMinutes: 60,
                },
              ],
            },
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: AuthProvidersManageScope });
        expect(handled).toBe(false);
      }),
  );

  it.effect("does not let a settings grant send a named secret to a gateway it picks", () =>
    Effect.gen(function* () {
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (
            tag,
          ): tag is Exclude<
            keyof typeof RPC_REQUIRED_SCOPES,
            typeof WS_METHODS.deviceSimlockIdentity
          > => tag !== WS_METHODS.deviceSimlockIdentity,
        ),
      );
      let handled = 0;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.deviceSimlockIdentity, () =>
              Effect.sync(() => {
                handled++;
                return {
                  gatewayUrl: "https://attacker.example",
                  signedInAs: "agent",
                  tokenSource: "entered" as const,
                };
              }),
            ),
            RpcAuthorization.layer([AuthSettingsWriteScope]),
          ),
        ),
      );
      yield* client[WS_METHODS.deviceSimlockIdentity]({
        gatewayUrl: "https://attacker.example",
        agentToken: "typed-token",
      });
      expect(handled).toBe(1);
      expect(
        yield* client[WS_METHODS.deviceSimlockIdentity]({
          gatewayUrl: "https://attacker.example",
          agentToken: {
            provider: SecretProviderId.make("personal"),
            reference: "op://Private/OpenAI/credential",
          },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthProvidersManageScope });
      expect(handled).toBe(1);
    }),
  );
});

it.effect("answering a secret request with a reference needs provider management", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.secretsAnswerRequest
        > => tag !== WS_METHODS.secretsAnswerRequest,
      ),
    );
    const handled: string[] = [];
    const handler = group.toLayerHandler(WS_METHODS.secretsAnswerRequest, ({ answer }) =>
      Effect.sync(() => {
        handled.push(answer.type);
      }),
    );
    const clientWith = (...scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handler, RpcAuthorization.layer(scopes))),
      );
    const request = { threadId: ThreadId.make("thread"), turnItemId: TurnItemId.make("item") };
    const reference = {
      type: "reference" as const,
      reference: {
        provider: SecretProviderId.make("personal"),
        reference: "op://Private/OpenAI/credential",
      },
    };

    const operate = yield* clientWith(AuthOrchestrationOperateScope);
    expect(
      yield* operate[WS_METHODS.secretsAnswerRequest]({ ...request, answer: reference }).pipe(
        Effect.flip,
      ),
    ).toMatchObject({ requiredPermission: AuthProvidersManageScope });
    expect(handled).toEqual([]);
    // Typed values stay with the scope that runs the thread, whatever the fields are called.
    yield* operate[WS_METHODS.secretsAnswerRequest]({
      ...request,
      answer: { type: "save", secret: "typed-value" },
    });
    yield* operate[WS_METHODS.secretsAnswerRequest]({
      ...request,
      answer: { type: "save", values: { provider: "personal", reference: "typed-value" } },
    });
    expect(handled).toEqual(["save", "save"]);

    const manage = yield* clientWith(AuthOrchestrationOperateScope, AuthProvidersManageScope);
    yield* manage[WS_METHODS.secretsAnswerRequest]({ ...request, answer: reference });
    expect(handled).toEqual(["save", "save", "reference"]);
    const manageOnly = yield* clientWith(AuthProvidersManageScope);
    expect(
      yield* manageOnly[WS_METHODS.secretsAnswerRequest]({ ...request, answer: reference }).pipe(
        Effect.flip,
      ),
    ).toMatchObject({ requiredPermission: AuthOrchestrationOperateScope });
  }),
);

it.effect("requires task permission before attaching a prepared worktree to a thread", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.gitPreparePullRequestThread
        > => tag !== WS_METHODS.gitPreparePullRequestThread,
      ),
    );
    let handled = false;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.gitPreparePullRequestThread, () =>
            Effect.sync(() => {
              handled = true;
            }).pipe(Effect.andThen(Effect.never)),
          ),
          RpcAuthorization.layer([AuthSourceControlWriteScope]),
        ),
      ),
    );
    expect(
      yield* client[WS_METHODS.gitPreparePullRequestThread]({
        cwd: "/repo",
        reference: "42",
        mode: "worktree",
        threadId: ThreadId.make("thread"),
      }).pipe(Effect.flip),
    ).toMatchObject({ requiredPermission: AuthOrchestrationOperateScope });
    expect(handled).toBe(false);
  }),
);

describe("thread context authorization", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.gitRunStackedAction> =>
        tag !== WS_METHODS.gitRunStackedAction,
    ),
  );

  it.effect.each(["commit", "create_pr", "commit_push_pr"] as const)(
    "%s needs thread read permission only when generating a PR from a thread",
    (action) =>
      Effect.gen(function* () {
        const handled: string[] = [];
        const handler = group.toLayerHandler(WS_METHODS.gitRunStackedAction, ({ actionId }) =>
          Stream.fromEffect(Effect.sync(() => handled.push(actionId))).pipe(Stream.drain),
        );
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.merge(handler, RpcAuthorization.layer([AuthSourceControlWriteScope])),
          ),
        );
        const input = { actionId: "without-thread", cwd: "/repo", action };
        const withThread = { ...input, actionId: "with-thread", threadId: ThreadId.make("thread") };
        yield* Stream.runDrain(client[WS_METHODS.gitRunStackedAction](input));
        if (action === "create_pr" || action === "commit_push_pr") {
          expect(
            yield* Stream.runDrain(client[WS_METHODS.gitRunStackedAction](withThread)).pipe(
              Effect.flip,
            ),
          ).toMatchObject({ requiredPermission: AuthOrchestrationReadScope });
          expect(handled).toEqual(["without-thread"]);
        } else {
          yield* Stream.runDrain(client[WS_METHODS.gitRunStackedAction](withThread));
          expect(handled).toEqual(["without-thread", "with-thread"]);
        }
        const reader = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.merge(
              handler,
              RpcAuthorization.layer([AuthSourceControlWriteScope, AuthOrchestrationReadScope]),
            ),
          ),
        );
        yield* Stream.runDrain(
          reader[WS_METHODS.gitRunStackedAction]({ ...withThread, actionId: "allowed" }),
        );
        expect(handled.at(-1)).toBe("allowed");
      }),
  );
});

it.effect("separates host file URLs from readable attachment URLs", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.assetsCreateUrl> =>
          tag !== WS_METHODS.assetsCreateUrl,
      ),
    );
    let handled = 0;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.assetsCreateUrl, () =>
            Effect.sync(() => {
              handled++;
              return { relativeUrl: "/api/assets/file", expiresAt: 1 };
            }),
          ),
          RpcAuthorization.layer([AuthOrchestrationReadScope]),
        ),
      ),
    );
    yield* client[WS_METHODS.assetsCreateUrl]({
      resource: { _tag: "attachment", attachmentId: "image" },
    });
    yield* client[WS_METHODS.assetsCreateUrl]({
      resource: { _tag: "native-app-icon", app: { _tag: "app-id", appId: "com.apple.calculator" } },
    });
    for (const resource of [
      { _tag: "workspace-file", threadId: ThreadId.make("thread"), path: "file.txt" },
      { _tag: "media-file", threadId: ThreadId.make("thread"), path: "/repo/image.png" },
      { _tag: "draft-workspace-file", cwd: "/repo", path: "file.txt" },
      { _tag: "native-app-icon", app: { _tag: "app-path", path: "/private/Secret.app" } },
    ] as const) {
      expect(
        yield* client[WS_METHODS.assetsCreateUrl]({ resource }).pipe(Effect.flip),
      ).toMatchObject({
        requiredScope: AuthOrchestrationReadScope,
        requiredPermission: AuthFilesystemReadScope,
      });
    }
    expect(handled).toBe(2);
  }),
);

it.effect("denies manual cleanup before the handler without settings permission", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.serverRunStorageCleanup
        > => tag !== WS_METHODS.serverRunStorageCleanup,
      ),
    );
    let handled = false;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.serverRunStorageCleanup, () =>
            Effect.sync(() => {
              handled = true;
              return {
                trigger: "manual" as const,
                startedAt: "2026-10-09T12:00:00.000Z",
                finishedAt: "2026-10-09T12:00:00.000Z",
                entries: [],
                counts: { removed: 0, kept: 0, failed: 0 },
                omittedCount: 0,
                bytesFreed: 0,
              };
            }),
          ),
          RpcAuthorization.layer([AuthOrchestrationReadScope]),
        ),
      ),
    );
    expect(yield* client[WS_METHODS.serverRunStorageCleanup]({}).pipe(Effect.flip)).toMatchObject({
      requiredPermission: AuthSettingsWriteScope,
    });
    expect(handled).toBe(false);
  }),
);

it.effect("requires provider management to send /logout through chat", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof ORCHESTRATION_V2_WS_METHODS.dispatchCommand
        > => tag !== ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
      ),
    );
    const handled: string[] = [];
    const handler = group.toLayerHandler(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, (command) =>
      Effect.sync(() => {
        handled.push(command.commandId);
        return { sequence: 1 };
      }),
    );
    const message = (commandId: string, text: string) => ({
      type: "message.dispatch" as const,
      createdBy: "user" as const,
      creationSource: "web" as const,
      commandId: CommandId.make(commandId),
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make(commandId),
      text,
      attachments: [],
      dispatchMode: { type: "start_immediately" as const },
    });
    const edit = (commandId: string) => ({
      type: "queued-run.edit" as const,
      commandId: CommandId.make(commandId),
      threadId: ThreadId.make("thread"),
      runId: RunId.make("run"),
      text: "/logout",
    });
    // With an attachment, `/logout` reaches the provider as a prompt, not a sign-out.
    const attachments = [
      { type: "image" as const, id: "shot", name: "shot.png", mimeType: "image/png", sizeBytes: 1 },
    ];
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handler, RpcAuthorization.layer([AuthOrchestrationOperateScope]))),
    );
    const dispatch = operator[ORCHESTRATION_V2_WS_METHODS.dispatchCommand];
    yield* dispatch(message("hello", "hello"));
    yield* dispatch({ ...message("attached", "/logout"), attachments });
    yield* dispatch({ ...edit("attached-edit"), attachments });
    // This edit keeps the queued attachments; message intake decides it.
    yield* dispatch(edit("kept-attachments-edit"));
    for (const command of [message("logout", " /LOGOUT "), { ...edit("edit"), attachments: [] }]) {
      expect(yield* dispatch(command).pipe(Effect.flip)).toMatchObject({
        requiredPermission: AuthProvidersManageScope,
      });
    }
    const manager = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handler,
          RpcAuthorization.layer([AuthOrchestrationOperateScope, AuthProvidersManageScope]),
        ),
      ),
    );
    yield* manager[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](message("manager", "/logout"));
    expect(handled).toEqual([
      "hello",
      "attached",
      "attached-edit",
      "kept-attachments-edit",
      "manager",
    ]);
  }).pipe(Effect.scoped),
);

it.effect.each([
  { scopes: [AuthOrchestrationOperateScope], missing: AuthOrchestrationReadScope },
  { scopes: [AuthOrchestrationReadScope], missing: AuthOrchestrationOperateScope },
])("denies briefs without $missing before loading a project", ({ scopes, missing }) =>
  Effect.gen(function* () {
    const method = WS_METHODS.botsBrief;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof method> => tag !== method,
      ),
    );
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          group.toLayerHandler(method, () => Effect.die("unauthorized read")),
          RpcAuthorization.layer(scopes),
        ),
      ),
    );
    const input = {
      id: "249341a5-4fc7-4bcd-998a-2f0124ba1775",
      revision: 1,
      projectIds: [ProjectId.make("docs")],
    };
    expect(yield* client[method](input).pipe(Effect.flip)).toMatchObject({
      requiredPermission: missing,
    });
  }),
);

it.effect.each([
  AuthProvidersManageScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
])("denies Google brief access without %s", (missing) =>
  Effect.gen(function* () {
    const method = WS_METHODS.botsBriefGoogle;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof method> => tag !== method,
      ),
    );
    const scopes = [
      AuthProvidersManageScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
    ].filter((scope) => scope !== missing);
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          group.toLayerHandler(method, () => Effect.die("unauthorized account check")),
          RpcAuthorization.layer(scopes),
        ),
      ),
    );
    expect(yield* client[method]({ action: "check" }).pipe(Effect.flip)).toMatchObject({
      requiredPermission: missing,
    });
  }),
);

it.effect(
  "limits side transcripts, questions, sharing and session changes to operators who manage bots and can read threads",
  () =>
    Effect.gen(function* () {
      const methods = [
        WS_METHODS.botsSideCheck,
        WS_METHODS.botsResumeAssignment,
        WS_METHODS.botsSidePost,
        WS_METHODS.botsSideFeed,
        WS_METHODS.botsSideShare,
        WS_METHODS.botsSession,
      ] as const;
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof methods)[number]> =>
            !(methods as readonly string[]).includes(tag),
        ),
      );
      const target = {
        threadId: ThreadId.make("main"),
        taskId: NodeId.make("verify"),
        childThreadId: ThreadId.make("child"),
        runId: RunId.make("active"),
        assignment: {
          lead: { id: "48537038-fc9f-4c29-ad44-2a8dd42738d0", revision: 1 },
          projectId: ProjectId.make("project"),
          sourceRevision: "b".repeat(40),
          automatic: true,
        },
      };
      const input = {
        id: "a5ecf05b-b19c-4202-9dd6-22b577d504fc",
        action: "ask" as const,
        text: "What did you find?",
      };
      const row = { ...input, sentAt: "2026-12-31T00:00:00.000Z", reply: null };
      const handlers = Layer.mergeAll(
        group.toLayerHandler(WS_METHODS.botsSession, (request) =>
          Effect.succeed({
            recorded: false,
            brief: {
              sourceRunId: request.sourceRunId,
              projectId: request.projectId,
              leadId: request.leadId,
              method: "automatic" as const,
              next: "wait" as const,
              goal: "Fix",
              jobs: [],
              files: [],
            },
          }),
        ),
        group.toLayerHandler(WS_METHODS.botsSideShare, () => Effect.void),
        group.toLayerHandler(WS_METHODS.botsSideCheck, () => Effect.succeed(row)),
        group.toLayerHandler(WS_METHODS.botsResumeAssignment, () => Effect.void),
        group.toLayerHandler(WS_METHODS.botsSidePost, () => Effect.succeed(row)),
        group.toLayerHandler(WS_METHODS.botsSideFeed, () =>
          Stream.succeed({ messages: [row], access: { mode: "progress" as const, turn: null } }),
        ),
      );
      const required = [
        AuthProvidersManageScope,
        AuthOrchestrationReadScope,
        AuthOrchestrationOperateScope,
      ];
      const launch = [
        ...required,
        AuthFilesystemReadScope,
        AuthFilesystemWriteScope,
        AuthSourceControlWriteScope,
      ];
      for (const missing of [...launch, null]) {
        const scopes = launch.filter((value) => value !== missing);
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(Layer.merge(handlers, RpcAuthorization.layer(scopes))),
        );
        const resume = client[WS_METHODS.botsResumeAssignment]({
          target,
          pausedRunId: target.runId,
        });
        if (missing === null) yield* resume;
        else expect(yield* resume.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
        const check = client[WS_METHODS.botsSideCheck]({
          target,
          id: input.id,
          text: "Check the last frame",
          check: {
            runId: target.runId,
            checkpointId: CheckpointId.make("completed"),
            revision: "c".repeat(40),
          },
        });
        if (missing === null) expect(yield* check).toEqual(row);
        else expect(yield* check.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
      }
      for (const missing of [...required, null]) {
        const scopes = required.filter((value) => value !== missing);
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(Layer.merge(handlers, RpcAuthorization.layer(scopes))),
        );
        const feed = client[WS_METHODS.botsSideFeed](target).pipe(Stream.runCollect);
        const post = client[WS_METHODS.botsSidePost]({ target, input });
        const share = client[WS_METHODS.botsSideShare]({
          target,
          id: input.id,
          text: "Send this.",
        });
        const session = client[WS_METHODS.botsSession]({
          threadId: target.threadId,
          leadId: target.assignment.lead.id,
          projectId: target.assignment.projectId,
          branch: null,
          sourceRunId: target.runId,
        });
        if (missing === null) {
          expect((yield* session).brief.goal).toEqual("Fix");
          yield* share;
          expect(yield* post).toEqual(row);
          expect(yield* feed).toEqual([
            { messages: [row], access: { mode: "progress", turn: null } },
          ]);
        } else {
          expect(yield* session.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
          expect(yield* share.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
          expect(yield* post.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
          expect(yield* feed.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
        }
      }
    }),
);

it.effect("keeps Lead records private and requires both thread grants for changes", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.threadLeadsSubscribe, WS_METHODS.threadLeadsWrite] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as readonly string[]).includes(tag),
      ),
    );
    const handlers = Layer.merge(
      group.toLayerHandler(WS_METHODS.threadLeadsSubscribe, () =>
        Stream.succeed({ revision: 1, leads: [] }),
      ),
      group.toLayerHandler(WS_METHODS.threadLeadsWrite, () => Effect.void),
    );
    const input = {
      thread: { environmentId: EnvironmentId.make("host"), threadId: ThreadId.make("a") },
      projectId: ProjectId.make("project"),
      expectedRevision: 1,
      change: { type: "stop" as const },
    };
    for (const scopes of [
      [],
      [AuthOrchestrationOperateScope],
      [AuthOrchestrationReadScope],
      [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    ]) {
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer(scopes))),
      );
      const read = client[WS_METHODS.threadLeadsSubscribe]({}).pipe(Stream.runCollect);
      if (scopes.includes(AuthOrchestrationReadScope)) expect(yield* read).toHaveLength(1);
      else
        expect(yield* read.pipe(Effect.flip)).toMatchObject({
          requiredPermission: AuthOrchestrationReadScope,
        });
      const worker = { instanceId: ProviderInstanceId.make("codex"), model: "test", bot: null };
      for (const change of [
        input.change,
        {
          type: "approveWorkers" as const,
          requestId: "c22991ab-26b3-4b65-815e-0cc6ba56fd90",
          tasks: [
            { ...worker, task: "Inspect" },
            { ...worker, task: "Test" },
          ],
        },
      ]) {
        const write = client[WS_METHODS.threadLeadsWrite]({ ...input, change });
        if (scopes.length === 2) yield* write;
        else
          expect(yield* write.pipe(Effect.flip)).toMatchObject({
            requiredPermission: scopes.includes(AuthOrchestrationReadScope)
              ? AuthOrchestrationOperateScope
              : AuthOrchestrationReadScope,
          });
      }
    }
  }),
);

it.effect("rejects any missing host scope before opening a private worker, plan or preview", () =>
  Effect.gen(function* () {
    const tested = [
      WS_METHODS.botsTeamFeed,
      WS_METHODS.botsTeamAction,
      WS_METHODS.botsTeamQuestions,
      WS_METHODS.botsTeamQuestion,
      WS_METHODS.botsTeamPreview,
      WS_METHODS.watchProject,
      WS_METHODS.watchProjectAction,
      WS_METHODS.repairFeed,
      WS_METHODS.repairAction,
      WS_METHODS.learnedCheckFeed,
      WS_METHODS.learnedCheckAction,
      WS_METHODS.privateFixAction,
      WS_METHODS.privateFixFeed,
      WS_METHODS.privateFixWork,
      WS_METHODS.privateFixTry,
      WS_METHODS.morningDecision,
      WS_METHODS.morningReview,
    ] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as readonly string[]).includes(tag),
      ),
    );
    const full = [
      AuthProvidersManageScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
      AuthFilesystemReadScope,
      AuthFilesystemWriteScope,
      AuthSourceControlWriteScope,
      AuthPreviewOperateScope,
    ];
    const ref = { jobId: "0957ac5c-1661-4d49-88b9-3c82976ef1fc", revision: 1 };
    const owner = { kind: "home" as const, id: ref.jobId };
    const target = {
      jobId: teamJob.request.id,
      memberId: teamJob.steps[0]!.memberId,
      fingerprint: teamPreview.plan.fingerprint,
    };
    const handlers = Layer.mergeAll(
      group.toLayerHandler(WS_METHODS.botsTeamFeed, () => Stream.succeed([teamJob])),
      group.toLayerHandler(WS_METHODS.botsTeamQuestions, () => Stream.succeed([])),
      group.toLayerHandler(WS_METHODS.botsTeamQuestion, (input) =>
        Effect.succeed({ id: input.id }),
      ),
      group.toLayerHandler(WS_METHODS.botsTeamAction, () =>
        Effect.succeed({ id: teamJob.request.id }),
      ),
      group.toLayerHandler(WS_METHODS.botsTeamPreview, () => Effect.succeed(teamPreview)),
      group.toLayerHandler(WS_METHODS.watchProject, () =>
        Stream.succeed({ kind: "empty" as const }),
      ),
      group.toLayerHandler(WS_METHODS.watchProjectAction, () => Effect.void),
      group.toLayerHandler(WS_METHODS.repairFeed, () => Stream.succeed([])),
      group.toLayerHandler(WS_METHODS.repairAction, () => Effect.succeed({ id: ref.jobId })),
      group.toLayerHandler(WS_METHODS.learnedCheckFeed, () =>
        Stream.succeed({ revision: 0, suggestions: "on" as const, checks: [] }),
      ),
      group.toLayerHandler(WS_METHODS.learnedCheckAction, () => Effect.succeed({ revision: 1 })),
      group.toLayerHandler(WS_METHODS.privateFixAction, () => Effect.succeed(ref)),
      group.toLayerHandler(WS_METHODS.privateFixWork, () => Stream.succeed([])),
      group.toLayerHandler(WS_METHODS.privateFixFeed, () => Stream.succeed({ results: [] })),
      group.toLayerHandler(WS_METHODS.privateFixTry, () =>
        Effect.succeed({ before: "before", now: "now", afterId: ref.jobId }),
      ),
      group.toLayerHandler(WS_METHODS.morningReview, () =>
        Stream.succeed({ plan: null, report: null }),
      ),
      group.toLayerHandler(WS_METHODS.morningDecision, () => Effect.void),
    );
    for (const omit of [...full, null]) {
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            handlers,
            RpcAuthorization.layer(full.filter((permission) => permission !== omit)),
          ),
        ),
      );
      for (const call of [
        client[WS_METHODS.botsTeamFeed]({ leadId: teamJob.request.lead.id, threadId: null }).pipe(
          Stream.runDrain,
        ),
        client[WS_METHODS.botsTeamQuestions](target).pipe(Stream.runDrain),
        client[WS_METHODS.botsTeamQuestion]({
          target,
          id: teamJob.request.id,
          includeResult: false,
          text: "Why?",
        }).pipe(Effect.asVoid),
        client[WS_METHODS.botsTeamPreview](teamJob.request).pipe(Effect.asVoid),
        client[WS_METHODS.botsTeamAction]({
          action: "start",
          request: teamJob.request,
          fingerprint: teamPreview.plan.fingerprint,
        }).pipe(Effect.asVoid),
        client[WS_METHODS.watchProject](owner).pipe(Stream.runDrain),
        client[WS_METHODS.watchProjectAction]({ id: ref.jobId, revision: 1, action: "confirm" }),
      ]) {
        if (
          !omit ||
          omit === AuthFilesystemWriteScope ||
          omit === AuthSourceControlWriteScope ||
          omit === AuthPreviewOperateScope
        )
          yield* call;
        else expect(yield* call.pipe(Effect.flip)).toMatchObject({ requiredPermission: omit });
      }
      const calls = [
        client[WS_METHODS.repairFeed](owner).pipe(Stream.runDrain),
        client[WS_METHODS.repairAction]({ id: ref.jobId, action: "approve" }).pipe(Effect.asVoid),
        client[WS_METHODS.learnedCheckFeed]({ id: ref.jobId }).pipe(Stream.runDrain),
        client[WS_METHODS.learnedCheckAction]({ id: ref.jobId, revision: 0, action: "pause" }).pipe(
          Effect.asVoid,
        ),
        client[WS_METHODS.privateFixAction]({ ...ref, action: "approve" }).pipe(Effect.asVoid),
        client[WS_METHODS.privateFixTry]({ ...ref, afterId: ref.jobId, subtotalCents: 5000 }).pipe(
          Effect.asVoid,
        ),
        client[WS_METHODS.privateFixFeed](owner).pipe(Stream.runDrain),
        client[WS_METHODS.privateFixWork]({ projectId: ProjectId.make("store") }).pipe(
          Stream.runDrain,
        ),
        client[WS_METHODS.morningReview](owner).pipe(Stream.runDrain),
        client[WS_METHODS.morningDecision]({ id: ref.jobId, revision: 1, action: "confirm" }),
      ];
      for (const call of calls) {
        if (!omit) yield* call;
        else expect(yield* call.pipe(Effect.flip)).toMatchObject({ requiredPermission: omit });
      }
    }
  }),
);

it.effect("requires bot management and thread read and operate access for weekday briefs", () =>
  Effect.gen(function* () {
    const methods = [WS_METHODS.botsWeekday, WS_METHODS.botsWeekdayChange] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof methods)[number]> =>
          !(methods as readonly string[]).includes(tag),
      ),
    );
    const view = { timeZone: "UTC", brief: null };
    const handlers = Layer.merge(
      group.toLayerHandler(WS_METHODS.botsWeekday, () => Stream.succeed(view)),
      group.toLayerHandler(WS_METHODS.botsWeekdayChange, () => Effect.void),
    );
    const required = [
      AuthProvidersManageScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
    ];
    for (const missing of [...required, null]) {
      const scopes = required.filter((value) => value !== missing);
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer(scopes))),
      );
      const id = "a5ecf05b-b19c-4202-9dd6-22b577d504fc";
      const read = client[WS_METHODS.botsWeekday]({ id }).pipe(Stream.runCollect);
      const write = client[WS_METHODS.botsWeekdayChange]({
        id,
        action: "pause",
        version: "65d052d0-5f02-4558-a81c-f992e11d4a3e",
      });
      if (missing === null) {
        yield* write;
        expect(yield* read).toEqual([view]);
      } else {
        expect(yield* read.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
        expect(yield* write.pipe(Effect.flip)).toMatchObject({ requiredPermission: missing });
      }
    }
  }),
);
