# Loopy Connect setup

Loopy uses the existing T3 Connect protocol. See [T3 Connect](../internals/06_t3-connect.md) for trust boundaries and [infra/relay/README.md](../../infra/relay/README.md#loopy-with-external-postgresql) for relay provisioning.

## Public application configuration

Connect is disabled in a fresh clone. The root `.env.example` points to T3’s production services. Leave it in place for the release checks. For a Loopy development build, create a root `.env.local` with public values from your own Clerk application and relay. Process variables override `.env.local`, which overrides `.env`.

```dotenv
T3CODE_CLERK_PUBLISHABLE_KEY=<publishable key>
T3CODE_CLERK_JWT_TEMPLATE=<JWT template name>
T3CODE_CLERK_CLI_OAUTH_CLIENT_ID=<public OAuth application client ID>
T3CODE_RELAY_URL=https://relay.example.com
```

`CLERK_SECRET_KEY` belongs only in relay secrets, never in client config. Client and bundled-server builds embed these values at build time; EAS preview/production environments need the publishable key, JWT template, and relay URL.

For the first Mac and phone test, use the same Clerk instance and relay on both devices. Leave passkeys disabled in Clerk until the Mac has a provisioning profile. The relay can run with `APNS_ENABLED=false` and no `FCM_SERVICE_ACCOUNT` while testing remote access without push notifications.

Rebuild both clients. Sign in on the Mac, enable sharing in Settings → Sharing & access, then sign in on the phone over cellular. Confirm that the Mac appears without manual pairing and can run a Replay turn. Unlink the Mac and verify the phone loses remote access. Remove the public configuration and rebuild to return to local-only mode.

Before testing CLI browser login, set `T3CODE_HOSTED_APP_URL` in the server process environment to a Loopy hosted web deployment serving `/connect`. The upstream default opens T3’s site.

## Clerk setup

### CLI OAuth application

Create a public OAuth application in Clerk (authorization code + PKCE):

1. Redirect URI: `http://127.0.0.1:34338/callback`
2. Scopes: `openid`, `profile`, `email`, `offline_access`
3. Enable **Device authorization grant** (required for headless/SSH login; Clerk enables it per account on request).
4. Set `T3CODE_CLERK_CLI_OAUTH_CLIENT_ID` to its public client ID.

### JWT template

Create a Clerk JWT template named `t3-relay` with `{ "aud": "t3-code-relay" }`. Set `T3CODE_CLERK_JWT_TEMPLATE=t3-relay` on clients and `CLERK_JWT_AUDIENCE=t3-code-relay` on the relay.

### Desktop OAuth redirects

Enable Clerk's Native API, then allow each desktop build's sign-in callback and page origin. Add callbacks to the SSO redirect allowlist. Add origins to `allowed_origins` via `PATCH https://api.clerk.com/v1/instance` (preserving existing entries).

| Build       | Callback               | Origin            |
| ----------- | ---------------------- | ----------------- |
| Development | `loopy-dev://app/`     | `loopy-dev://app` |
| Mac Preview | `loopy-preview://app/` | `loopy://app`     |
| Stable      | `loopy://app/`         | `loopy://app`     |

Mac Preview has its own callback so the browser returns to it when Stable is also installed. Its origin stays `loopy://app` to keep existing browser storage. Allow the Preview callback before publishing a Preview that uses it. If Clerk refuses an unlisted callback, Google sign-in fails in Preview while email codes still work.

### Android native sign-in redirects

In Clerk **Native applications > Allowlist for mobile SSO redirect**, allow each variant's callback:

| Variant     | Callback                                      |
| ----------- | --------------------------------------------- |
| Development | `clerk://dev.buildloopy.app.dev.callback`     |
| Preview     | `clerk://dev.buildloopy.app.preview.callback` |
| Production  | `clerk://dev.buildloopy.app.callback`         |

### Restricting sign-ups

Use Clerk's allowlist or Restricted mode for new sign-ups (an enabled empty allowlist blocks all sign-ups). Ban the account in Clerk to revoke existing sessions.

## Android FCM push setup

The relay sends Android push notifications directly via FCM HTTP v1 (no Expo Push account required):

1. Register each Android package (`dev.buildloopy.app.{dev,preview}` / `dev.buildloopy.app`) in Firebase and download `google-services.json`.
2. Pass `T3CODE_ANDROID_GOOGLE_SERVICES_FILE=/abs/path/google-services.json` when prebuilding/building locally or as an EAS file variable (available to fingerprint generation as well).
3. Enable the FCM API and store the Firebase service-account JSON only in the relay's `FCM_SERVICE_ACCOUNT` secret (never in EAS app env or the repo). Set `APNS_ENABLED=false` for an Android-only relay stage.
4. For local smoke/watch verification without deploying a relay, use `vp run push:android:smoke` and `vp run push:android:watch` from `infra/relay`.

## Desktop passkeys

The build accepts a Clerk publishable key with ordinary Developer ID signing. To enable native passkeys in a signed Loopy build (`io.github.aaf1007.loopy`), follow these steps.

1. Create an explicit macOS App ID with **Associated Domains** and a matching distribution provisioning profile.
2. In Clerk Native API settings, add an iOS app with the same Apple Team ID and bundle ID, and verify `https://<frontend-api>/.well-known/apple-app-site-association` includes `<TEAM_ID>.io.github.aaf1007.loopy`.
3. Configure signing per [Apple signing and notarization](./03_release.md#apple-signing-and-notarization-macos). Local signed builds use `T3CODE_APPLE_TEAM_ID`, `T3CODE_MACOS_PROVISIONING_PROFILE`, and optionally `T3CODE_CLERK_PASSKEY_RP_DOMAINS`. Bump the build version after changing Associated Domains so macOS refreshes cached Shared Web Credentials.

Unsigned `dev:desktop` cannot exercise passkeys. For renderer HMR with passkeys, launch an installed signed build against `vp run dev:web`:

```sh
VITE_DEV_SERVER_URL=http://127.0.0.1:5733 T3CODE_PORT=13773 \
  "/Applications/Loopy.app/Contents/MacOS/Loopy"
```
