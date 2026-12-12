# Installing ClassAct on macOS

For macOS 12 Monterey or later. There is one disk image for Macs with Apple
silicon and one for Macs with an Intel processor.

## Checklist

1. **Download** the disk image for your Mac:
   `ClassAct-<version>-macOS-Apple-Silicon.dmg` or
   `ClassAct-<version>-macOS-Intel.dmg`. (Apple menu  › **About This
   Mac**: "Chip: Apple M…" is Apple silicon; "Processor: … Intel" is Intel.)
2. **Check it** (optional): compare its SHA-256 with the release's
   ([how](verify.md#macos)).
3. **Install**: open the disk image and drag **ClassAct** onto the
   **Applications** folder in the same window.
4. **Open ClassAct** from Applications or Launchpad, then eject the
   ClassAct disk (in Finder's sidebar, or drag it to the Trash).
5. **The first time**, macOS checks the app. If it says it **could not
   verify** ClassAct, follow [the steps below](#apple-could-not-verify-classact).

The disk image window shows these steps too.

## Apple could not verify ClassAct

Apple notarises apps whose developers have an Apple Developer ID: Apple
scans them and records that it did. **The release notes say whether a
release is notarised.**

- **A notarised release:** the first time it opens, macOS asks whether you
  want to open an app downloaded from the internet. Click **Open**.
- **A release that is not notarised:** macOS says **"ClassAct" Not Opened —
  Apple could not verify "ClassAct" is free of malware that may harm your
  Mac or compromise your privacy.** This means Apple has not checked this
  copy. It does not mean a problem was found. To open it, using Apple's own
  setting, which applies to ClassAct only:
  1. Click **Done**.
  2. Open **System Settings** › **Privacy & Security**.
  3. Scroll down to **Security**. Next to *"ClassAct" was blocked to protect
     your Mac*, click **Open Anyway**.
  4. Enter your password (or use Touch ID), then click **Open Anyway**
     again.

  You do this once for each new version. Apple describes the same steps in
  [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac).

Do not turn off Gatekeeper or other security settings to install ClassAct.

**If macOS says ClassAct "is damaged and can't be opened"**, the download is
incomplete or has been changed since it was built. Do not try to get round
the message: delete the disk image and the app, download it again, and
[check its SHA-256](verify.md#macos). If a download whose checksum matches
still shows this message, report it to the project.

## Other questions macOS may ask

- **"ClassAct wants to use your confidential information stored in
  'ClassAct Safe Storage' in your keychain."** ClassAct keeps saved
  credentials (such as a CourtListener token) encrypted with a key in your
  keychain. Click **Always Allow**. Releases that are not signed with a
  Developer ID may ask again after an update.
- **"Do you want the application ClassAct to accept incoming network
  connections?"** Workspaces connect directly to your colleagues' computers.
  Click **Allow** if you share workspaces; otherwise either answer is fine.

## Updates

ClassAct checks for new versions while it runs. A release signed with a
Developer ID downloads its update when you agree and installs it when
ClassAct restarts. Otherwise ClassAct tells you about the new version and
opens its release page: download the new disk image and drag ClassAct to
Applications again, choosing **Replace**. Your data is kept either way.

## Uninstalling

Quit ClassAct and drag it from Applications to the Trash. Your campaigns,
documents, settings and workspace identity stay in
`~/Library/Application Support/ClassAct`, and reinstalling picks them up
again. Delete that folder yourself to remove them too.
