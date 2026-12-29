# Loopy release

`.github/workflows/loopy-release.yml` builds the desktop app on GitHub-hosted runners. What it builds depends on how it starts:

| Start                                   | Platforms                                                       | Result                                                   |
| --------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------- |
| `vX.Y.Z` tag                            | macOS (Apple Silicon, Intel), Linux (x64, arm64), Windows (x64) | A **draft** Stable release                               |
| Manual run                              | The same five builds                                            | Workflow artifacts only, unsigned                        |
| Green push to `main`                    | macOS only                                                      | A signed Preview, published automatically                |
| Push to `loopy-labs` in `aaf1007/loopy` | macOS only                                                      | A signed public Labs prerelease, published automatically |

Linux and Windows builds are always unsigned. macOS tag builds are signed and notarized while the repository variable `LOOPY_SIGNED_RELEASES` is `true`. Without it they are ad-hoc signed: users open them the first time with right-click → Open, and installed apps cannot auto-update, because macOS only applies updates whose signature matches a real developer identity.

Because Preview covers only macOS, a green Preview says nothing about Linux or Windows. Do a [dry run](#dry-run) before tagging. Upstream's `release.yml` and the workflows it calls stay disabled in this repository's Actions settings. Leave those files unedited so upstream merges stay clean.

## macOS signing setup

Preview, Labs and `LOOPY_SIGNED_RELEASES` need this. In the Apple Developer site, as the team's Account Holder or Admin:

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

Preview builds turn on Loopy Connect with Loopy’s relay and Clerk development instance. Their public ids live in the build job’s `env` in `loopy-release.yml`. Labs, tag and manual builds leave Connect off until Loopy has a production Clerk instance. Removing the ids later does not turn Connect off for Macs that already linked, because the server restarts their tunnels from the stored link. Unlink those Macs instead. Every build rejects bundles containing T3’s Clerk or relay identifiers from `.env.example`, and a Preview fails if its bundle lacks Loopy’s relay, Clerk key or JWT template.

## Publish a public Labs beta

A push to `loopy-labs` is a release. Review the source for publication and run `vp run check:changed` against the previous published base first. From a clean, tested checkout, `git push origin HEAD:refs/heads/loopy-labs` publishes both macOS architectures when signing and notarization pass. Only push reviewed commits. Avoid force pushes. Manual workflow runs remain unsigned dry runs.

The [Labs prerelease](https://github.com/aaf1007/loopy/releases/tag/labs) carries both installers, their SHA-256 checksums and `labs-mac.yml`. The numbered release links to the exact source commit. Confirm both archives appear in the feed, and compare `commit.txt` with the tested revision and About. All downloads and the branch are public.

Install **Loopy Labs** alongside existing apps. It uses `~/.loopy-labs` for host state and its private launcher, `~/Library/Application Support/loopy-labs` for Electron data, and `loopy-labs://` for callbacks. Like Preview it leaves the shared PATH command alone. Use a test project since opening the same project folder still shares the files. The development-only checkout example and hosted sign-in are disabled.

To pause publication, set the repository variable `LOOPY_LABS_DISABLED` to `true` and cancel any pending Labs run. This leaves the current feed available. To fix a broken release, push a tested corrective commit that descends from the published build. An older app may need the matching pre-update profile. Keep that backup separate.

## Test a merge in Loopy Preview

After **Fork CI** passes on a push to `main`, **Loopy Release** builds the tested commit as long as it remains on `main`. New merges do not interrupt publication. Pull requests, failed checks and manual CI runs cannot start a signed Preview. Set the repository variable `LOOPY_PREVIEW_DISABLED` to `true` to pause automatic builds. Remove the variable to resume on the next green push.

Preview requires the signing setup above. On `aaf1007/loopy`, publication runs one build at a time. A build can replace the live feed only if its version is at least as high and its commit matches or descends from the published Preview tag. This allows retries and prevents late builds from rolling back the app. A superseded run fails with a summary and leaves the feed unchanged. The workflow publishes a numbered GitHub prerelease with both signed Mac installers. Its tag matches the app version and points to the commit that was built. The [rolling `preview` release](https://github.com/aaf1007/loopy/releases/tag/preview) links to that numbered release and supplies the current installers and update feed for buildloopy.dev and installed apps. The regular latest release stays on Stable. The repository must allow updating the rolling prerelease assets.

1. Download [Apple Silicon](https://github.com/aaf1007/loopy/releases/download/preview/Loopy-Preview-arm64.dmg) or [Intel](https://github.com/aaf1007/loopy/releases/download/preview/Loopy-Preview-x64.dmg). Install **Loopy (Preview)** alongside **Loopy (Beta)**. Replace an Actions-only Preview manually once. Check the version and short commit in About against the release notes and `commit.txt`. The fixed tag can still point at the first build.
2. On first launch, start fresh or import project paths and display and editing preferences from the local Beta profile. Import leaves threads, credentials and managed worktrees behind. **Projects still use the original files.** Use a separate checkout for isolated changes.
3. Preview stores its database, settings, launcher and managed worktrees in `~/.loopy-preview` and its Electron profile in `~/Library/Application Support/loopy-preview`. Use `~/.loopy-preview/bin/loopy` for its CLI and `loopy-preview://` for links. Provider CLI logins and remote servers can still be shared.
4. With automatic updates enabled, Preview checks its own `preview-mac.yml` on startup and periodically, downloads a newer Preview and waits for you to restart. Verify the update from a previous signed build on both architectures. The workflow uploads both versioned ZIPs before the manifest and retains the previous pair for downloads in progress.
5. Check parallel worktrees, messages, restart recovery and any changed features. Reopen Stable and confirm its history and settings are intact. To pause builds set `LOOPY_PREVIEW_DISABLED=true` and cancel any pending publication. This leaves the last feed available. For a bad update, publish a newer corrected Preview. Keep a working installer and back up Preview data with Preview closed before upgrading. An older build may require its matching data backup. Actions retains each run's `loopy-preview-mac-arm64` and `loopy-preview-mac-x64` artifacts for seven days, including `commit-<arch>.txt`.
6. To promote, verify the SHA from the tested build against its completed run and tag **that SHA** with the next Stable version after approval. Smoke-test the resulting Stable draft separately. Its app identity and updater differ from Preview.

### Refresh the Preview guide

Keep [the guide](../../apps/web/src/components/onboarding/PreviewGuide.tsx) aligned with features
people can use in the packaged build. Use the same controls as the app with in-memory sample data.
Check each chapter offline and verify the sample cannot start agents or change project files. Bump `PREVIEW_GUIDE_EDITION` in
[the guide host](../../apps/web/src/components/onboarding/PreviewGuideHost.tsx) only when returning
testers should see a new walkthrough. Routine builds keep the same edition.

On a fresh Preview profile check Welcome, finish setup, try a chapter, skip the guide and restart.
Check that it stays closed, then replay it from **Settings → About** and the command palette.
Also test upgrading a profile that saw the previous edition. Stable should still start the workspace tour.

## Dry run

Actions → **Loopy Release** → Run workflow. It builds all five targets unsigned as `<package version>-dryrun.<run number>`, merges the macOS updater manifest, and uploads one `desktop-<platform>-<arch>` artifact per target plus `updater-manifest`. It creates no tag or release. Compare the files with the previous Stable release's assets, because a dry run skips the step that attaches them to a release.

The macOS dry-run app has Stable's identity and opens Stable's data in `~/.loopy`. Don't launch it on a Mac where you use Stable. Unsigned Mac apps open only with right-click → Open.

## Cut a release

1. Choose a version higher than every published Loopy release; installed apps only update to a higher version. The tag sets the version, whatever the repository's `package.json` files say.
2. Set `TESTED_SHA` to the full verified commit and tag it with the approved version, for example `git tag v0.2.0 "${TESTED_SHA:?}" && git push origin v0.2.0`.
3. The workflow creates the draft **Loopy v0.2.0** with these files. A tag with a suffix (`v0.2.0-beta.1`) makes a prerelease, which installed apps never update to.

| Platform | Files                                        | Updater manifest                                |
| -------- | -------------------------------------------- | ----------------------------------------------- |
| macOS    | DMG and ZIP per architecture, with blockmaps | `latest-mac.yml`, listing both architectures    |
| Linux    | AppImage and `.deb` per architecture         | `latest-linux.yml` and `latest-linux-arm64.yml` |
| Windows  | x64 installer, with blockmap                 | `latest.yml`                                    |

## Test the draft, then publish

Installed apps cannot see a draft, so testing it is safe.

1. Download the DMG for your Mac, install it, and launch it. An ad-hoc signed app opens with right-click → Open. A notarized app opens without a Gatekeeper warning; `spctl -a -vv` on the installed app reports `source=Notarized Developer ID`.
2. The Intel build is never launched in CI. On Apple Silicon it runs under Rosetta, so install the x64 DMG once too.
3. Open `latest-mac.yml` from the draft and check that it lists an `arm64` and an `x64` ZIP.
4. CI builds the Linux and Windows apps but never launches them. Install and open each on a real machine, or say in the release notes that they are untested. Windows SmartScreen warns about the unsigned installer.
5. Publish the draft with **Set as the latest release** checked. Installed apps find it on their next update check. From the second release on, keep the previous version installed and check that it updates.

Once a release is published, installed apps only move to higher versions. Fix a bad release with a higher version.

To retry a failed or bad draft, delete the draft and its tag (`git push origin :refs/tags/v0.2.0`), fix the problem, and tag again.
