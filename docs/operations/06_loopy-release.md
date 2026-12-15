# Loopy macOS release

`.github/workflows/loopy-release.yml` builds Loopy for Apple Silicon and Intel Macs on GitHub-hosted runners. A `vX.Y.Z` tag produces a **draft** release; a manual run is an unsigned dry run. Tag builds are ad-hoc signed: users open them the first time with right-click → Open, and installed apps cannot auto-update, because macOS only applies updates whose signature matches a real developer identity. Set the repository variable `LOOPY_SIGNED_RELEASES` to `true` to sign and notarize tag builds instead. Upstream's `release.yml` and the workflows it calls stay disabled in this repository's Actions settings. Leave those files unedited so upstream merges stay clean.

## Signing setup

Only needed for `LOOPY_SIGNED_RELEASES`. In the Apple Developer site, as the team's Account Holder or Admin:

1. **Developer ID Application certificate.** Create it under Certificates (it needs a CSR from Keychain Access), install it, then export it from Keychain Access with its private key as a password-protected `.p12`.
2. **Notarization key.** In App Store Connect → Users and Access → Integrations → App Store Connect API, create a team key with the Developer role. Download the `.p8` (Apple offers it once) and note its Key ID and the Issuer ID.
3. **Team ID.** Shown under Membership details.

Ordinary Developer ID signing supports Clerk sign-in. Native [desktop passkeys](./02_connect-setup.md#desktop-passkeys) additionally require an App ID, a provisioning profile, and Associated Domains.

In GitHub → Settings → Secrets and variables → Actions:

| Name               | Kind     | Value                                                                  |
| ------------------ | -------- | ---------------------------------------------------------------------- |
| `CSC_LINK`         | secret   | the `.p12`, base64: `base64 -i cert.p12 \| gh secret set CSC_LINK`     |
| `CSC_KEY_PASSWORD` | secret   | the `.p12` password                                                    |
| `APPLE_API_KEY`    | secret   | the `.p8` file's text: `gh secret set APPLE_API_KEY < AuthKey_XXXX.p8` |
| `APPLE_API_KEY_ID` | secret   | the key's Key ID                                                       |
| `APPLE_API_ISSUER` | secret   | the Issuer ID                                                          |
| `APPLE_TEAM_ID`    | variable | the 10-character Team ID                                               |

With `LOOPY_SIGNED_RELEASES` set, a tag build stops in Preflight and names whatever is missing. The workflow also checks that the app is signed by `APPLE_TEAM_ID`, so a wrong certificate fails the build.

The release workflow currently leaves Connect disabled. Keep Loopy development credentials in local configuration. The build rejects bundles containing T3’s Clerk or relay identifiers from `.env.example`.

## Test a merge in Loopy Preview

After **Fork CI** passes on a push to `main`, **Loopy Release** waits two minutes and checks that the tested commit is still the tip of `main`. A newer push supersedes it, even when the newer CI run is still pending. Already-started packages finish independently. Pull requests, failed checks and manual CI runs cannot start a signed Preview. Set the repository variable `LOOPY_PREVIEW_DISABLED` to `true` to pause automatic builds. Remove the variable to resume on the next green push.

Preview requires the signing setup above. Each run produces two signed, notarized macOS disk images, retained for seven days as Actions artifacts. Anyone with read access to the repository who can download Actions artifacts can access them. This workflow never tags a commit or publishes a Preview on GitHub Releases.

1. In **Actions → Loopy Release**, open the completed run and check the source commit in the summary. Download `loopy-preview-mac-arm64` for Apple Silicon or `loopy-preview-mac-x64` for Intel. The archive contains a DMG and `commit.txt` with the full source SHA.
2. Install **Loopy (Preview)** alongside **Loopy (Beta)**. Confirm the version and short commit in About. To update, quit Preview and replace only the Preview app with a newer build. Automatic builds do not install themselves. Preview ignores Stable and Nightly update feeds.
3. Use a disposable project or an independent checkout. Preview stores its database, settings, launcher and managed worktrees in `~/.loopy-preview` and its Electron profile in `~/Library/Application Support/loopy-preview`. Use `~/.loopy-preview/bin/loopy` for its CLI. Preview accepts `loopy-preview://` pairing and prompt links. Existing Git checkouts, provider CLI logins and remote servers can still be shared if you use them in both apps.
4. Check parallel worktrees, messages, restart recovery and any changed features. Reopen Stable and confirm its history and settings are intact. For a rollback, keep the last working installer and back up Preview data with Preview closed before upgrading. An older build may require its matching data backup.
5. To promote, verify the SHA from `commit.txt` against the checked commit and tag **that SHA** with the next stable version after approval. Smoke-test the resulting Stable draft separately. Its app identity and updater differ from Preview.

## Dry run

Actions → **Loopy Release** → Run workflow. It builds both architectures unsigned as `<package version>-dryrun.<run number>`, merges the updater manifest, and uploads the `desktop-mac-arm64`, `desktop-mac-x64` and `updater-manifest` artifacts. It creates no tag or release. Unsigned apps open only with right-click → Open.

## Cut a release

1. Choose a version higher than every published Loopy release; installed apps only update to a higher version. The tag sets the version, whatever the repository's `package.json` files say.
2. Set `TESTED_SHA` to the full verified commit and tag it with the approved version, for example `git tag v0.2.0 "${TESTED_SHA:?}" && git push origin v0.2.0`.
3. The workflow creates the draft **Loopy v0.2.0** with both DMGs and ZIPs, their blockmaps, and one `latest-mac.yml` that lists both architectures. A tag with a suffix (`v0.2.0-beta.1`) makes a prerelease, which installed apps never update to.

## Test the draft, then publish

Installed apps cannot see a draft, so testing it is safe.

1. Download the DMG for your Mac, install it, and launch it. An ad-hoc signed app opens with right-click → Open. A notarized app opens without a Gatekeeper warning; `spctl -a -vv` on the installed app reports `source=Notarized Developer ID`.
2. The Intel build is never launched in CI. On Apple Silicon it runs under Rosetta, so install the x64 DMG once too.
3. Open `latest-mac.yml` from the draft and check that it lists an `arm64` and an `x64` ZIP.
4. Publish the draft with **Set as the latest release** checked. Installed apps find it on their next update check. From the second release on, keep the previous version installed and check that it updates.

To retry a failed or bad release, delete the draft and its tag (`git push origin :refs/tags/v0.2.0`), fix the problem, and tag again.
