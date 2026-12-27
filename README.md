# Dhikr

An offline Android dhikr counter with daily goals and a personal dhikr list.

![Dhikr preview](screenshots/covers/thumbnail.png)

[Download the Android APK](https://github.com/UranikSejdiu/dhikr/releases/latest) · [Light screenshots](screenshots/light) · [Dark screenshots](screenshots/dark)

Independent Expo app with its own pnpm lockfile, fonts, components,
configuration and database. No workspace dependencies are required.

Android identity: `com.dhiker.counter`. Deep link scheme: `dhikercounter`.
Local database: `dhikr_data`.

## Develop and verify

Use Node 24, then run these commands in this directory:

```sh
pnpm install --frozen-lockfile
pnpm start
pnpm run validate
npx expo config --type public
pnpm run bundle:check
```

## Backups

Settings shows when the last backup was saved. Weekly auto-export is optional: pick a
folder, and a copy is saved there when you open the app a week or more after the last
one. The last two copies are kept.

## Logo and palette

Dhikr uses an emerald prayer-bead mark with pearl, mint, and gold details.
Vector artwork is defined in `scripts/export-branding.cjs`. SVG exports and
launcher, adaptive, themed, splash, and store PNGs live in `assets/branding/`.
Run `pnpm run branding:export` to regenerate them.
Light and dark colors are defined in `src/constants/theme.ts` and checked by
`pnpm run check:theme`. The in-app header uses the same mark as the launcher.

## Build an APK

Install the Android SDK and JDK 17 or 21, configure `ANDROID_HOME` and `JAVA_HOME`,
then run:

```sh
pnpm run build:apk
```

The script generates the native project with `--no-clean`, runs `assembleRelease`,
and copies the APK to `build/Dhikr-<version>.apk`. Generated native files and APKs
are ignored by Git. The build uses only this app's dependencies.

The local project has its own release key in `credentials/release-keystore.jks`
and its passwords/alias in `credentials/keystore.properties`. These files are
ignored by Git and kept outside generated native folders. Back them up securely;
future updates must use the same key. Never commit or publish them.

On a fresh checkout, restore those credentials before building updates. For a
brand-new app that has never been distributed, `pnpm run signing:create` creates
a new key and refuses to overwrite existing credentials. Local builds without
credentials fall back to Android's debug key; CI requires release signing.

See [the release guide](.github/RELEASING.md) for signing and publishing.

Version name comes from this app's `package.json`; increment
`app.json` → `expo.android.versionCode` for each new Android release. Prebuild
syncs both into Android. EAS preview and production profiles also produce APKs;
EAS requires linking this app to your own Expo project first.

## Save backups on Android

In Settings → Backup & restore, tap **Export** to save a JSON backup with
Android's file picker. Tap **Import** to select a backup and review it before
restoring your counts.

## Android system backup and phone transfer

The Android app participates in system backup and phone-to-phone transfer.
Its rules include the Dhikr database, saved preferences, and the last recovery
copy on Android 11 and older, and both cloud backup and device transfer on
Android 12 and newer. Temporary exports and device-bound SecureStore data are
excluded. Existing theme and vibration preferences migrate to portable storage
when the updated app is opened.

Enable backup in the phone's Android/Google or supported manufacturer backup
settings. Scheduling and restore availability are controlled by the phone's
backup provider. Samsung Cloud, Smart Switch, and Temporary Cloud Backup have
different support depending on model, software, and transfer method; declaring
Android backup support cannot guarantee that every Samsung service restores
third-party app data. Export backup remains available for a manual transfer.

Restoring requires the same Android package and signing key, with a compatible
app version installed on the destination. Google Auto Backup has a 25 MB limit
per app; device transfer and manufacturer services can have different limits.

References: [Android Auto Backup](https://developer.android.com/identity/data/autobackup),
[Samsung backup options](https://www.samsung.com/us/support/answer/ANS10002780/).

## App updates

The updater reads releases from `UranikSejdiu/dhikr` on GitHub.
Build and publishing instructions are in
[RELEASING.md](.github/RELEASING.md).

Settings → About & updates checks only stable `dhikr-v<version>` releases with an
attached `Dhikr-<version>.apk`. Hub `v<version>` releases are ignored. Checks
run once at app startup. Returning from the background does not check again,
even after several hours or a failed startup check. A background launch waits
until the app first enters the foreground. **Check for updates** requests a
fresh check on demand.
Failed checks are shown as failures; a recent previously detected update is
labelled as cached. Installation uses Android's normal installer and keeps a
downloaded APK available for retry.

Dhikr checks its own release tags rather than the repository-wide latest
release. Historical Hub releases have been removed; their Git tags remain.

The workflow derives the release tag from the APK's version, publishes
automatically when a push to main introduces a new version, and rejects
existing releases. Update `package.json`, `app.json` version, and Android
`versionCode` together before publishing a new tagged release.

## Performance and battery use

Counter taps update one in-memory record and persist immediately through the
ordered write queue. They do not copy the full catalog or delay saving counts.
Refreshing same-day records does not issue a rollover UPDATE. The first tap
after midnight and returning to the app both refresh daily-count behavior.

Counter animations and warning timers stop when leaving the screen or putting
the app in the background. Fireworks use one shared animation timeline and
respect the system's reduced-motion preference. Haptic preference reads are
shared; extreme tap bursts and repeated warnings have bounded vibration rates.
Goal completion uses one success effect. List rows and the counter title are memoized, and the list keeps a
smaller render window for long catalogs.

The counter shows the total as its main number, with today's count against
the daily goal below it. The daily goal never stops counting; reaching it
celebrates once. "Reset today" removes today's taps from today and from the
total; "Reset all" clears both.

Vibration is one setting in the Counter card: Off, Every tap (a light tick on
each tap and a stronger buzz every 33) or Every 33 (silent taps, a buzz every
33 of today's count). Reaching the daily goal gives a long double buzz in
every mode except Off, and Off also silences button vibrations. Installs that
had the older vibration switches keep their choice.
The screen stays on while the counter is open and the app is in front; turn
this off in Settings. The goal is still stored in the `daily_limit` column and
backup field, so older backups import unchanged.

The regression suite checks rapid counts, 3,000-record catalogs, rollback,
resets, midnight, background transitions, haptic calls, animation cleanup, and
startup-only and manual update checks. These are work-count and correctness checks;
frame time and battery savings must be measured on a release build on a phone.

## Backup and restore

Settings → Backup & restore → Export saves a `dhikr.backup` version 1 JSON file
with Dhikr's names, counts, goals, and ordering. Import replaces Dhikr's
existing counts in one transaction and first saves a private recovery copy.
Malformed backups, unsupported versions, and other apps' backups (including
retired Personal Hub backups) are rejected before writes. Exported backups can
be imported into Dhikr on another device.

Icons use Flaticon Uicons: https://www.flaticon.com/uicons.

## License and usage

The author's original work in this app is offered under the repository's
[PolyForm Noncommercial License 1.0.0](../../LICENSE.md). It permits use,
modification, and sharing for permitted purposes, including its express grants
to specified charitable, educational, research, public-service, and government
organizations. Uses outside those permissions require a separate agreement.

Read the [usage guide](../../USAGE.md), [copyright notice](../../NOTICE.md), and
[third-party notices](../../THIRD_PARTY_NOTICES.md). The official license governs
without additional restrictions from these summaries. Dependencies, assets, and
previously valid license grants retain their existing permissions.
