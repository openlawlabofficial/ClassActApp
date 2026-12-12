# Installing ClassAct on Windows

For Windows 10 and 11, on any PC (Intel, AMD or ARM). One installer works
on all of them and installs the right version for your computer.

## Checklist

1. **Download** `ClassAct-<version>-Windows-Setup.exe` from the release's
   download table.
2. **Check it** (optional): compare its SHA-256 with the release's
   ([how](verify.md#windows)).
3. **Open it** from your Downloads folder. If *Windows protected your PC*
   appears, read [below](#windows-protected-your-pc) first.
4. **Install**: click **Next**, choose whether you want a desktop shortcut,
   then **Install**. Administrator rights are not needed.
5. **Open ClassAct**: leave **Open ClassAct now** ticked and click
   **Finish**. Later, open it from the Start menu.

## The installer

| Page | What happens |
| --- | --- |
| Welcome | Which version is being installed, and that your data stays on this computer. |
| Shortcuts | ClassAct is always added to the Start menu; tick or untick **Create a desktop shortcut**. The page shows where ClassAct is installed. |
| Installing | Progress. ClassAct installs for your Windows account in `%LOCALAPPDATA%\Programs\ClassAct`. If it is already installed, it is updated where it is (an older copy installed for everyone on the computer asks for administrator permission to update). |
| Finished | **Open ClassAct now**, ticked by default. |

## Windows protected your PC

Microsoft Defender SmartScreen shows this blue message for programs it does
not recognise, which includes every program that is not code-signed and new
releases of signed ones until enough people have run them. **The release
notes say whether the installer is code-signed.**

1. Click **More info**.
2. Check the **App** is `ClassAct-<version>-Windows-Setup.exe`, and the
   **Publisher**:
   - for a code-signed release, the publisher the release notes name;
   - for a release that is not code-signed, *Unknown publisher*, as
     expected.
3. Click **Run anyway**.

SmartScreen's message means *unrecognised*, not *harmful*. If you want to be
sure the file is the one the project built before you run it, [check its
SHA-256](verify.md#windows) first.

Your browser may also say the file "isn't commonly downloaded". In
Microsoft Edge, open the download's **…** menu › **Keep**, then **Show
more** › **Keep anyway**. In Chrome, choose **Keep**.

**A different message:** if Microsoft Defender or another antivirus program
says it **found a threat** (for example "Threat found" or a named
detection), do not run the file. Delete it and report it to the project.
Do not turn off Defender or SmartScreen to install ClassAct.

## Updates

ClassAct checks for new versions while it runs. When one is available it
asks before downloading; when you choose **Restart now**, it closes,
installs the update without showing the installer, and opens again. Your
data, shortcuts and settings are kept. You can also run a newer installer
over the old one at any time.

## Uninstalling

**Settings** › **Apps** › **ClassAct** › **Uninstall** (or Control Panel › **Uninstall a program**).
The uninstaller removes the application only: your campaigns, documents,
settings and workspace identity stay in `%APPDATA%\ClassAct`, and
reinstalling picks them up again. Delete that folder yourself to remove them
too.

## For IT administrators

- Silent install for the current user: `ClassAct-<version>-Windows-Setup.exe /S`
  (add `--no-desktop-shortcut` to skip the desktop shortcut).
- Silent uninstall: `"%LOCALAPPDATA%\Programs\ClassAct\Uninstall ClassAct.exe" /S`.
- The installer holds both the x64 and the ARM64 application and installs
  the one that matches Windows.
