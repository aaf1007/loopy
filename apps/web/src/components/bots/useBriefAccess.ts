import { briefSourcesFor, gmailFor, googleCheckFor } from "@t3tools/client-runtime/bot-jobs";
import type { BriefAccess, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentQuery } from "~/state/query";

export function useBriefAccess(
  environmentId: EnvironmentId,
  view: "brief" | "profile" | "mail" | "inbox" | "quick" | null,
) {
  const host = useEnvironment(environmentId);
  const canRead = useAtomValue(serverEnvironment.botsBrief.permissionAtom(environmentId));
  const connected = host?.connection.phase === "connected" && host.entry.enabled;
  const supported = host?.serverConfig?.environment.capabilities.botBrief;
  const canReadApps = useAtomValue(serverEnvironment.botsBriefApps.permissionAtom(environmentId));
  const canUseApps = !!(
    connected &&
    supported &&
    canRead &&
    canReadApps &&
    host?.serverConfig?.environment.capabilities.briefApps
  );
  const canConnect = useAtomValue(serverEnvironment.botsBriefGoogle.permissionAtom(environmentId));
  const caps = host?.serverConfig?.environment.capabilities;
  const scoped = caps?.botAppAccess === true;
  const google = canConnect && !!caps?.briefGoogle;
  const subscribe =
    canUseApps &&
    (view === "brief" ||
      (scoped &&
        (view === "profile" ||
          (view === "quick" && google && caps?.botQuickBrief === true) ||
          (view === "inbox" && google && caps?.botBriefMail === true) ||
          (view === "mail" && google && caps?.botReviewedMail === true))));
  const sourceState = useEnvironmentQuery(
    subscribe ? serverEnvironment.botsBriefAccess({ environmentId, input: {} }) : null,
  );
  const access = subscribe && sourceState.isSuccess && !sourceState.error ? sourceState.data : null;
  return {
    host,
    connected,
    supported,
    canRead,
    canUseApps,
    access,
    scoped,
    google,
    canReviewMail: google && scoped && caps?.botReviewedMail === true,
    sourceError: subscribe && !!sourceState.error,
  };
}

export function googleSourcesFor(access: BriefAccess | null, id: string) {
  const mail = gmailFor(access, id);
  return briefSourcesFor(access, { botId: id, scoped: true })
    .filter((source) => !source.sample)
    .map((source) => ({
      ...source,
      denied: googleCheckFor(access, source.key)?.denied === true,
      canWrite: source.kind === "mail" && source.key === mail?.key,
    }));
}

export function useBriefCoverageLabels() {
  const gt = useGT();
  return {
    checked: gt("Checked"),
    offline: gt("Offline"),
    limited: gt("Rate limited"),
    incomplete: gt("Some records could not be read"),
    denied: gt("Access denied"),
    truncated: gt("Partial · 50 record limit"),
  };
}
