# Checking a download

Every release lists the SHA-256 checksum of each download in its notes, and
of every file on the release page in `SHA256SUMS.txt`. A checksum is a
fingerprint of the file's exact contents: if yours matches, you have exactly
the file the project's release workflow built, not a damaged or altered
copy. This is optional, and it is most useful when an operating system
says it does not recognise the publisher.

The checksums come from the same release page as the file. They show that
your download is complete and unchanged; they cannot vouch for the release
page itself.

## Windows

In the folder with your download, open PowerShell (in File Explorer: type
`powershell` in the address bar and press Enter) and run:

```powershell
Get-FileHash .\ClassAct-<version>-Windows-Setup.exe -Algorithm SHA256
```

Compare the **Hash** with the release's line for that file (upper and lower
case don't matter).

For a code-signed release you can also right-click the file › **Properties**
› **Digital Signatures**: the signer should be the publisher named in the
release notes, and **Details** should say the signature is OK.

## macOS

In Terminal:

```bash
shasum -a 256 ~/Downloads/ClassAct-<version>-macOS-Apple-Silicon.dmg
```

For a signed and notarised release you can also check the installed app:
`spctl --assess --verbose /Applications/ClassAct.app` says
`source=Notarized Developer ID`.

## Linux

Download `SHA256SUMS.txt` from the release into the same folder as your
download, then:

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
```

It prints `OK` next to each file it checked.

## Build provenance

When the project's repository is public, each release also carries GitHub
[artifact attestations](https://docs.github.com/actions/security-guides/using-artifact-attestations-to-establish-provenance-for-builds):
signed records of the repository, commit and workflow run that built each
file. The release notes say when they are available. With the
[GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify ClassAct-<version>-Windows-Setup.exe --repo <owner>/<repository>
```
