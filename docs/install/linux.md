# Installing ClassAct on Linux

Two kinds of package, for 64-bit Intel/AMD computers (x86-64) and for
64-bit ARM:

| Your system | Download | Installs as |
| --- | --- | --- |
| Ubuntu, Debian, Linux Mint, Pop!_OS and other Debian-based systems | `classact_<version>_amd64.deb` (`_arm64.deb` on ARM) | a system package: an entry in your applications menu (Office), the `classact` command, updates with your other packages' tools |
| Fedora, openSUSE, Arch and others | `ClassAct-<version>-Linux-x86_64.AppImage` (`-arm64.AppImage` on ARM) | a single file you keep anywhere and run; nothing is installed |

On Ubuntu 24.04 and later, use the .deb: Ubuntu's security settings stop
the AppImage's sandbox from starting (the .deb installs the permission
ClassAct needs).

Linux packages are not signed. You can confirm a download is the one the
project built by [checking its SHA-256](verify.md#linux).

## .deb checklist

1. **Download** `classact_<version>_amd64.deb`.
2. **Check it** (optional): `sha256sum -c SHA256SUMS.txt --ignore-missing`
   ([how](verify.md#linux)).
3. **Install**: double-click it if your system opens .deb files in a
   software installer, or in a terminal in your Downloads folder run:

   ```bash
   sudo apt install ./classact_<version>_amd64.deb
   ```

   apt installs the few system libraries ClassAct uses if they are missing.
4. **Open ClassAct** from your applications menu (it is under **Office**,
   and a search for "ClassAct", "legal" or "class action" finds it), or run
   `classact`.

The package installs ClassAct in `/opt/ClassAct`, its icons in every size,
its menu entry, and on Ubuntu 24.04 and later an AppArmor profile that lets
Chromium's sandbox run.

**Updating:** ClassAct tells you when a new version is out and opens its
release page. Install the new .deb the same way, over the old one; your data
is kept. **Removing:** `sudo apt remove classact` (your data in
`~/.config/ClassAct` is kept).

## AppImage checklist

1. **Download** `ClassAct-<version>-Linux-x86_64.AppImage`, and move it
   where you keep applications (for example `~/Applications`).
2. **Check it** (optional): `sha256sum -c SHA256SUMS.txt --ignore-missing`
   ([how](verify.md#linux)).
3. **Allow it to run**: in your file manager open the file's
   **Properties** › **Permissions** and tick **Allow executing file as
   program**, or run:

   ```bash
   chmod +x ClassAct-<version>-Linux-x86_64.AppImage
   ```

4. **Open ClassAct**: double-click the file. AppImages need FUSE 2; if it
   does not start, install it:

   | Distribution | Command |
   | --- | --- |
   | Fedora | `sudo dnf install fuse-libs` |
   | openSUSE | `sudo zypper install libfuse2` |
   | Arch | `sudo pacman -S fuse2` |
   | Debian, Ubuntu 22.04 | `sudo apt install libfuse2` |

   Without FUSE, `./ClassAct-<version>-Linux-x86_64.AppImage --appimage-extract-and-run`
   also works.
5. **A menu entry** (optional): tools such as *Gear Lever* or
   *AppImageLauncher* add AppImages to your applications menu.

**Updating:** ClassAct offers new versions itself, downloads them when you
agree, and replaces the AppImage when it restarts. **Removing:** delete the
file (your data in `~/.config/ClassAct` is kept).

## Saved credentials

ClassAct keeps saved credentials (such as a CourtListener token) encrypted
with your desktop's keyring (GNOME Keyring or KWallet). Without one, it
keeps them in files only your user account can read, and **Settings** says
so.
