# Installing ClassAct

ClassAct is free, independent, open-source software for planning class
actions. It runs on your own computer: your campaigns, documents and
settings stay there, and installing, updating or uninstalling ClassAct never
removes them. Its source code, and the automated workflow that builds every
download from it, are kept together in the project's repository, and each
release names the exact commit and workflow run it was built from.

Read this before you download: some operating system messages appear
before ClassAct's own installer opens.

## 1. Choose your download

Downloads are on the project's [Releases page](https://github.com/openlawlabofficial/ClassActApp/releases).
Each release lists the **one file** for each kind of computer at the top.
The other files on that page (`.yml`, `.zip`, `.blockmap`) are used by
ClassAct's automatic updates; you don't need them.

| Your computer | Download | Guide |
| --- | --- | --- |
| Windows 10 or 11 (any PC: Intel, AMD or ARM) | `ClassAct-<version>-Windows-Setup.exe` | [Windows](windows.md) |
| Mac with Apple silicon (M1 or later) | `ClassAct-<version>-macOS-Apple-Silicon.dmg` | [macOS](macos.md) |
| Mac with an Intel processor | `ClassAct-<version>-macOS-Intel.dmg` | [macOS](macos.md) |
| Ubuntu, Debian, Linux Mint, Pop!_OS | `classact_<version>_amd64.deb` | [Linux](linux.md) |
| Other Linux distributions | `ClassAct-<version>-Linux-x86_64.AppImage` | [Linux](linux.md) |
| Linux on 64-bit ARM | `classact_<version>_arm64.deb` or `ClassAct-<version>-Linux-arm64.AppImage` | [Linux](linux.md) |

**Which Mac do I have?** Choose Apple menu  › **About This Mac**.
"Chip: Apple M1" (or M2, M3 and so on) means Apple silicon; "Processor: …
Intel" means Intel.

## 2. Check your download (optional)

Each release lists the SHA-256 checksum of every download, in its notes and
in `SHA256SUMS.txt`. If the checksum of the file you downloaded matches,
you have exactly the file the project's workflow built. See
[Checking a download](verify.md).

## 3. Install

Follow the guide for your system: [Windows](windows.md), [macOS](macos.md)
or [Linux](linux.md). No other software, account or subscription is needed.

## 4. Security messages: what they mean

Windows and macOS check who published an app before they open it, using
code-signing certificates from Microsoft-trusted authorities and Apple.
**Each release's notes say whether that release is code-signed (Windows) and
notarised by Apple (macOS).** When a release is not:

- **Windows** may show *Windows protected your PC* and *Unknown publisher*.
  That means Windows does not recognise the publisher. It does not mean a
  problem was found. [What to do](windows.md#windows-protected-your-pc).
- **macOS** says it *could not verify* ClassAct the first time it opens.
  That means Apple has not checked this copy. It does not mean a problem was
  found. Apple's own **Open Anyway** setting opens it, for ClassAct only.
  [What to do](macos.md#apple-could-not-verify-classact).

Never turn off your computer's security protections to install ClassAct.
If an antivirus program reports that it **found a threat** in a ClassAct
download, that is different from the messages above: do not open the file.
Delete it and report it to the project.

## 5. Open ClassAct

ClassAct opens to your campaigns. It works fully without an internet
connection; it uses the network only for things you choose (sharing a
workspace with colleagues, CourtListener searches) and to check for updates.

## Updates

ClassAct checks for new versions while it runs (**Help** › **Check for
Updates Automatically** turns this off). Depending on your system it
installs the update when ClassAct restarts, or tells you about the new
version and opens its release page. Your data is kept either way, and
before a new version first opens your data, ClassAct keeps a backup copy.
See your system's guide.

## Where your data is

| System | Folder |
| --- | --- |
| Windows | `%APPDATA%\ClassAct` |
| macOS | `~/Library/Application Support/ClassAct` |
| Linux | `~/.config/ClassAct` |

**File** › **Show Data Folder** opens it. Uninstalling leaves it in place;
reinstalling picks it up again. Details: [Desktop app](../desktop.md#your-data).
