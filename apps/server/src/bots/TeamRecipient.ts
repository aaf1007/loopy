import {
  BotError,
  isProviderAvailable,
  isProviderTextGenerationCapable,
  textGeneratorForSelection,
  type ServerProvider,
  type ServerSettings,
  type TeamRequest,
} from "@t3tools/contracts";
import {
  implementationReviewDestination,
  implementationReviewerBlocker,
} from "@t3tools/shared/implementationReview";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { hash } from "./checkout/Checkout.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const unsupported = () =>
  new BotError({
    code: "unsupported",
    message: "Choose an available model that can work without tools.",
  });

export const resolve = Effect.fn("TeamRecipient.resolve")(function* (
  settings: ServerSettings,
  providers: readonly ServerProvider[],
  request: Pick<TeamRequest, "model" | "projectId">,
) {
  const { model, projectId } = request;
  const { instanceId } = model;
  const address = implementationReviewDestination(settings, instanceId);
  if (
    !address ||
    address.id !== model.destination ||
    !address.host ||
    implementationReviewerBlocker({ settings, projectId, reviewer: model })
  )
    return yield* unsupported();
  const generator = textGeneratorForSelection(settings, instanceId);
  if (generator) {
    return { host: address.host, account: hash(yield* encode(generator)) };
  }
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (
    !provider ||
    provider.driver !== "claudeAgent" ||
    !provider.enabled ||
    !provider.installed ||
    !isProviderAvailable(provider) ||
    !isProviderTextGenerationCapable(provider) ||
    provider.auth.status !== "authenticated" ||
    provider.status === "error" ||
    !provider.models.some(
      (entry) => entry.slug === model.model && entry.supportsTextGeneration !== false,
    )
  )
    return yield* unsupported();
  return {
    host: address.host,
    account: hash(
      yield* encode([
        settings.providerInstances[instanceId],
        provider.auth.profileId,
        provider.auth.email,
      ]),
    ),
  };
}, Effect.mapError(unsupported));
