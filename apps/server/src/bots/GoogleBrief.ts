import {
  BotError,
  BriefSource,
  GmailMessage,
  type GmailReview,
  type TeamMemberRef,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type BriefGoogleAccount,
  type BriefGoogleInput,
  type BriefGoogleCheck,
} from "@t3tools/contracts";
import type { GoogleAppConnection } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { ServerConfig } from "../config.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { openSession, type BriefReadIssue, type BriefReader } from "./BriefReader.ts";
import { BotService } from "./BotService.ts";
import * as GoogleReader from "./GoogleReader.ts";

type Delivery = { bot: TeamMemberRef; envelope: GmailReview; text: string };
const isMessage = Schema.is(GmailMessage);
const STORE = "brief-google-sources";
const labels = { mail: "Gmail", calendar: "Google Calendar" } as const;
const kinds = ["mail", "calendar"] as const;
// The host keeps account identities and bot permissions. Codex keeps the sign-in.
const Saved = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String.check(Schema.isMaxLength(64)),
    sources: Schema.Array(BriefSource).check(Schema.isMaxLength(kinds.length)),
  }),
);
const encode = Schema.encodeEffect(Saved);
const decode = Schema.decodeEffect(Saved);
const changed = () =>
  new BotError({ code: "conflict", message: "The Google account changed. Check access again." });
const unsaved = () =>
  new BotError({ code: "storage", message: "Could not save Google access on this host." });

export type Service = Effect.Success<ReturnType<typeof makeWith>>;
export const unsupported: Service["manage"] = () =>
  Effect.fail(
    new BotError({ code: "unsupported", message: "Google is unavailable on this host." }),
  );

export const makeWith = Effect.fn("GoogleBrief.makeWith")(function* (
  open: Effect.Effect<GoogleAppConnection, BriefReadIssue, Scope.Scope>,
) {
  const bots = yield* BotService;
  const store = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const writes = yield* Semaphore.make(1);
  const none = { version: "none", sources: [] as readonly BriefSource[], unavailable: false };
  const saved = yield* store.get(STORE).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(none),
        onSome: (bytes) =>
          decode(new TextDecoder().decode(bytes)).pipe(
            Effect.map((value) => ({ ...value, unavailable: false })),
          ),
      }),
    ),
    Effect.orElseSucceed(() => ({ ...none, unavailable: true })),
  );
  const state = yield* SubscriptionRef.make({
    ...saved,
    checks: [] as readonly BriefGoogleCheck[],
  });
  const access = SubscriptionRef.get(state);
  const observe =
    (version: string): GoogleReader.ObserveProfile =>
    (kind, profile) =>
      SubscriptionRef.update(state, (current) => {
        if (current.version !== version) return current;
        const source = current.sources.find((source) => source.kind === kind);
        if (!source) return current;
        const key = source.key;
        const denied = profile?.key !== key;
        const check = {
          key,
          denied,
          ...(kind === "mail" &&
            !denied && {
              mail: profile.available ?? { saveDraft: false, send: false },
            }),
        };
        const previous = current.checks.find((item) => item.key === key);
        if (Equal.equals(previous, check)) return current;
        return {
          ...current,
          checks: [...current.checks.filter((item) => item.key !== key), check],
        };
      });
  const session = Effect.fn("GoogleBrief.openSession")(function* (
    authorize: Effect.Effect<void, BotError>,
  ) {
    const { version } = yield* access;
    return yield* GoogleReader.makeSession(
      open,
      (ref) =>
        authorize.pipe(
          Effect.mapError(() => "denied" as const),
          Effect.andThen(access),
          Effect.flatMap(({ sources }) => {
            const source = sources.find(
              (item) => item.key === ref.key && item.revision === ref.revision,
            );
            return source ? Effect.succeed(source) : Effect.fail("denied" as const);
          }),
        ),
      observe(version),
    ).pipe(Effect.provideService(Digest.Digest, digest));
  });
  const check = Effect.fn("GoogleBrief.check")(function* (
    selected: readonly BriefSource["kind"][],
  ) {
    const { identify } = yield* session(Effect.void);
    return yield* Effect.forEach(selected, (kind) =>
      identify(kind).pipe(
        Effect.match({
          onSuccess: ({ key, account, available: mail }): BriefGoogleAccount => ({
            kind,
            found: { key, account, ...(mail && { mail }) },
            issue: null,
          }),
          onFailure: (issue): BriefGoogleAccount => ({
            kind,
            found: null,
            issue: issue === "incomplete" ? "denied" : issue,
          }),
        }),
      ),
    );
  }, Effect.scoped);
  const save = Effect.fn("GoogleBrief.save")(
    function* (
      update: (sources: readonly BriefSource[]) => readonly BriefSource[],
      expectedVersion?: string,
    ) {
      const current = yield* access;
      if (current.unavailable) return yield* unsaved();
      if (expectedVersion !== undefined && current.version !== expectedVersion)
        return yield* changed();
      const next = { version: yield* random.uuidV4(), sources: update(current.sources) };
      yield* encode(next).pipe(
        Effect.flatMap((value) => store.set(STORE, new TextEncoder().encode(value))),
        Effect.mapError(unsaved),
      );
      yield* SubscriptionRef.update(state, ({ checks }) => ({
        ...next,
        unavailable: false,
        checks: checks.filter((item) => next.sources.some((source) => source.key === item.key)),
      }));
    },
    Effect.uninterruptible,
    writes.withPermits(1),
  );
  const manage = Effect.fn("GoogleBrief.manage")(function* (
    input: BriefGoogleInput,
  ): Effect.fn.Return<readonly BriefGoogleAccount[], BotError> {
    if (input.action === "disconnect") {
      yield* save((sources) => sources.filter((source) => source.key !== input.key));
      return [];
    }
    if (input.action === "check") return yield* check(input.kind ? [input.kind] : kinds);
    const { version, sources } = yield* access;
    const { grant } = input;
    if (grant) {
      if (grant.version !== version) return yield* changed();
      yield* bots.requireRevision(grant);
    }
    if (input.action === "revoke") {
      const source = sources.find((item) => item.key === input.key);
      if (!source?.botIds?.includes(input.grant.id)) return yield* changed();
      const botIds = source.botIds.filter((id) => id !== input.grant.id);
      const readGrants = source.readGrants?.filter(({ id }) => id !== input.grant.id);
      const mail = source.mail?.filter(({ id }) => id !== input.grant.id);
      yield* save(
        (items) =>
          items.map((item) =>
            item.key === source.key
              ? { ...item, botIds, ...(mail && { mail }), ...(readGrants && { readGrants }) }
              : item,
          ),
        version,
      );
      return [];
    }
    const selected = kinds.filter((kind) =>
      input.keys.some((key) => key.startsWith(GoogleReader.profilePrefix(kind))),
    );
    const permissions = input.grant?.mail;
    if (permissions && (input.keys.length !== 1 || selected[0] !== "mail")) return yield* changed();
    const accounts = yield* check(selected);
    const readVersion = grant ? yield* random.uuidV4() : undefined;
    const chosen = accounts.flatMap(({ kind, found }): BriefSource[] => {
      if (!found || !input.keys.includes(found.key)) return [];
      const existing = sources.find((source) => source.key === found.key);
      const ids = existing?.botIds ?? [];
      const added =
        grant && readVersion && !ids.includes(grant.id)
          ? { id: grant.id, version: readVersion }
          : null;
      const botIds = added ? [...ids, added.id] : ids;
      const reads = existing?.readGrants ?? [];
      const readGrants = added ? [...reads, added] : reads;
      let mail = existing?.mail;
      if (grant && permissions) {
        const { saveDraft, send } = permissions;
        if ((saveDraft && !found.mail?.saveDraft) || (send && !found.mail?.send)) return [];
        mail = (mail ?? []).filter(({ id }) => id !== grant.id);
        if (saveDraft || send) mail = [...mail, { id: grant.id, saveDraft, send }];
      }
      return [
        {
          key: found.key,
          account: found.account,
          kind,
          revision: 1,
          label: labels[kind],
          sample: false,
          botIds,
          ...(readGrants.length && { readGrants }),
          ...(mail?.length && { mail }),
        },
      ];
    });
    if (chosen.length !== new Set(input.keys).size) return yield* changed();
    if (grant) yield* bots.requireRevision(grant);
    yield* save(
      (sources) => [
        ...sources.filter((source) => !chosen.some((item) => item.kind === source.kind)),
        ...chosen,
      ],
      version,
    );
    return accounts;
  });
  const authorizeMail = Effect.fn("GoogleBrief.authorizeMail")(function* ({
    bot,
    envelope,
    text,
  }: Delivery) {
    const { version, key, ...message } = envelope;
    const current = yield* access;
    const source = current.sources.find(
      (source) => source.kind === "mail" && !source.sample && source.key === key,
    );
    const grant = source?.mail?.find((grant) => grant.id === bot.id);
    if (
      current.unavailable ||
      version !== current.version ||
      !grant?.[message.operation] ||
      source?.account !== message.from ||
      !source.botIds?.includes(bot.id) ||
      !isMessage({ ...message, text })
    )
      return yield* changed();
    yield* bots.requireRevision(bot, "work");
    return { ...message, text };
  });
  const dispatch = Effect.fn("GoogleBrief.dispatch")(function* (
    input: Delivery,
    claim: Effect.Effect<unknown, BotError>,
    verifySource?: Effect.Effect<void, BotError, Scope.Scope>,
  ): Effect.fn.Return<"confirmed" | "unknown", BotError, Scope.Scope> {
    const message = yield* authorizeMail(input);
    const connection = yield* open.pipe(Effect.mapError(changed));
    const writer = connection.mail;
    if (!writer?.available[message.operation]) return yield* changed();
    const { identify } = yield* GoogleReader.makeSession(
      Effect.succeed(connection),
      () => Effect.fail("denied"),
      observe(input.envelope.version),
    ).pipe(Effect.provideService(Digest.Digest, digest));
    const checkAccount = identify("mail").pipe(
      Effect.mapError(changed),
      Effect.filterOrFail(
        (account) => account.key === input.envelope.key && account.account === message.from,
        changed,
      ),
    );
    if (verifySource) yield* verifySource;
    yield* checkAccount;
    // The durable claim consumes this approval even if the connection dies before we get a receipt.
    yield* authorizeMail(input).pipe(Effect.andThen(claim), writes.withPermits(1));
    const result = yield* writer.perform(message);
    if (result !== "confirmed") return "unknown";
    return yield* checkAccount.pipe(
      Effect.match({ onSuccess: () => "confirmed" as const, onFailure: () => "unknown" as const }),
    );
  }, Effect.scoped);
  return {
    access,
    changes: SubscriptionRef.changes(state),
    session,
    manage,
    authorizeMail,
    dispatch,
  };
});

export const make = Effect.gen(function* () {
  const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const { stateDir } = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const cwd = (yield* Path.Path).join(stateDir, "connected-apps");
  // Each session is a Codex process.
  const slots = yield* Semaphore.make(2);
  return yield* makeWith(
    Effect.gen(function* () {
      // Only the host's default Codex. Another profile can belong to a different account.
      const id = defaultInstanceIdForDriver(ProviderDriverKind.make("codex"));
      const codex = yield* instances.getInstance(id);
      if (!codex?.enabled || !codex.openGoogleApps) return yield* Effect.fail("offline" as const);
      yield* Effect.acquireRelease(slots.take(1), () => slots.release(1));
      yield* fs
        .makeDirectory(cwd, { recursive: true, mode: 0o700 })
        .pipe(Effect.mapError(() => "offline" as const));
      return yield* codex.openGoogleApps(cwd);
    }),
  );
});

/** Adds the connected Google sources. Morning reviews keep the plain reader, so mail never routes work. */
export const withGoogle = (base: BriefReader, google: Service): BriefReader => {
  const access = Effect.zipWith(base.access, google.access, (sample, live) => ({
    ...sample,
    sources: [...sample.sources, ...live.sources],
    google: { version: live.version, unavailable: live.unavailable, checks: live.checks },
  }));
  return {
    ...base,
    access,
    changes: Stream.merge(base.changes, google.changes).pipe(
      Stream.mapEffect(() => access),
      Stream.changesWith(
        (a, b) =>
          a.version === b.version &&
          a.unavailable === b.unavailable &&
          a.google.version === b.google.version &&
          a.google.checks === b.google.checks,
      ),
    ),
    session: Effect.fn("GoogleBrief.session")(function* (authorize: Effect.Effect<void, BotError>) {
      const sample = yield* openSession(base, authorize);
      const live = yield* google.session(authorize);
      const of = (key: string) =>
        google.access.pipe(
          Effect.map(({ sources }) =>
            sources.some((source) => source.key === key) ? live : sample,
          ),
        );
      return {
        page: (input) => Effect.flatMap(of(input.source.key), (reader) => reader.page(input)),
        current: (ref, entries) =>
          Effect.flatMap(of(ref.key), (reader) => reader.current(ref, entries)),
      };
    }),
  };
};
