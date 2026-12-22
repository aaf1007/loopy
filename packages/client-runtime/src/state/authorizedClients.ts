import type { AuthClientSession, AuthPairingLink } from "@t3tools/contracts";

/** Sessions T3 Connect minted for a device signed in to the linked account. */
export const CLOUD_CONNECT_SESSION_SUBJECT = "cloud-connect";

export function describeAuthorizedClient(session: Pick<AuthClientSession, "client" | "subject">): {
  readonly name: string;
  /** What the name leaves out: platform when the client has its own label, and its address. */
  readonly details: string;
} {
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- `client` is device metadata here, not an RPC client.
  const { label, os, browser, ipAddress } = session.client;
  const join = (parts: ReadonlyArray<string | undefined>) => parts.filter(Boolean).join(" · ");
  return {
    name: label ?? (join([os, browser]) || session.subject),
    details: join(label === undefined ? [ipAddress] : [os, browser, ipAddress]),
  };
}

/** This client first, then connected ones, then the most recently signed in. */
export function sortAuthorizedClients(
  sessions: ReadonlyArray<AuthClientSession>,
): ReadonlyArray<AuthClientSession> {
  // Hermes has no `toSorted`.
  return [...sessions].sort((left, right) => {
    if (left.current !== right.current) return left.current ? -1 : 1;
    if (left.connected !== right.connected) return left.connected ? -1 : 1;
    return right.issuedAt.epochMilliseconds - left.issuedAt.epochMilliseconds;
  });
}

/** Newest first. */
export function sortPairingLinks(
  links: ReadonlyArray<AuthPairingLink>,
): ReadonlyArray<AuthPairingLink> {
  return [...links].sort(
    (left, right) => right.createdAt.epochMilliseconds - left.createdAt.epochMilliseconds,
  );
}
