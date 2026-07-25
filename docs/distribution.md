# Distributing CotEditor for Windows

What actually happens when the installer runs on a machine that is not the one
that built it, and what can and cannot be done about it.

Three things get confused with each other constantly, so keep them apart:

| Concern | Decided by | Fixable in this repo? |
| --- | --- | --- |
| "Windows protected your PC" (SmartScreen) | Mark-of-the-Web **and** the signing certificate's reputation | Partly — see below |
| Antivirus flagging or quarantining | Each engine's heuristics, plus publisher reputation | Partly |
| "Do you want to allow this app to make changes" (UAC) | The installer's manifest and install mode | **Yes — already guaranteed** |

---

## Administrator rights: not required, by construction

The installer never asks for elevation and cannot elevate itself.

- `perMachine: false` makes electron-builder emit `RequestExecutionLevel user`
  for both the installer and the uninstaller.
- `allowElevation: false` drops `MULTIUSER_INSTALLMODE_ALLOW_ELEVATION`, so the
  install-mode page renders its "all users" option **disabled**, labelled
  "(must run as admin)". That check keys off `UAC_IsAdmin`, which is false for
  any ordinary launch — even from an administrator account, because UAC hands
  the process a filtered token. The `UAC_RunElevated` path is therefore
  unreachable unless someone deliberately right-clicks → *Run as administrator*.
- Every installer registry write is HKCU: the Explorer verb under
  `Software\Classes\*\shell\CotEditor` and the `cot` directory appended to
  `HKCU\Environment\Path`. There are no HKLM writes anywhere.
- The app installs to `%LOCALAPPDATA%\Programs\CotEditor` and, at runtime,
  writes only under `%APPDATA%`, `%LOCALAPPDATA%` and `%TEMP%`.

Verify it on a built installer rather than trusting the config:

```powershell
python -c "
d=open('dist/CotEditor-Setup-1.21.0.exe','rb').read(3000000)
i=d.find(b'<assembly'); j=d.find(b'</assembly>', i)
print(d[i:j+11].decode('latin-1'))
"
```

Expect `requestedExecutionLevel level=\"asInvoker\"`.

---

## SmartScreen: the transport matters as much as the signature

SmartScreen screens a file only when it carries the **Mark-of-the-Web**, an
alternate data stream a browser or messenger attaches to downloads.

- **Copied by USB stick, LAN share, or `scp`** → no mark → SmartScreen never
  engages. Combined with the per-user install above, that route already produces
  no "Windows protected your PC" and no UAC prompt today.
- **Downloaded through a browser, chat app or email client** → marked → screened.
  With no established reputation the warning appears, and the only way past it is
  *More info → Run anyway*, or clearing the mark first:

  ```powershell
  Unblock-File .\CotEditor-Setup-1.21.0.exe
  ```

  (equivalently: right-click → Properties → **Unblock**). Clearing the mark is a
  decision the recipient makes about a file they trust; it is not something the
  build can do for them.

Windows 11 machines with **Smart App Control** enabled apply their own signature
check independent of Mark-of-the-Web, and will block an unsigned or
low-reputation binary regardless of how it arrived.

### What signing does and does not buy

The local build is signed with a **self-signed** certificate
(`npm run signing:cert`). That is worth having — it makes the binary tamper
evident and keeps the toolchain honest — but the trust is local:
`npm run signing:trust` imports the root into *your* `CurrentUser` stores, and no
other machine has it. Elsewhere the signature is present but untrusted, and
Windows shows the certificate's subject, which reads
`CotEditor Windows Port (local build)`.

A certificate from a public CA changes that. Be clear about what each class does:

- **OV** (including SignPath Foundation's free certificates for open-source
  projects): removes "Unknown Publisher" and gives SmartScreen a stable identity
  to accumulate reputation against. Reputation builds with downloads over time —
  **early downloads of a marked file can still be screened.**
- **EV**: historically conferred SmartScreen reputation immediately. Microsoft no
  longer guarantees this, but it remains the strongest option, and the only one
  that credibly targets "no prompt from the first download".

There is no free route to immediate reputation, and no code change substitutes
for one.

### The release pipeline

`.github/workflows/release.yml` builds and signs through SignPath. Signing has to
happen in CI because SignPath holds the key and attributes signatures to a build
it can verify; local `npm run package` keeps using the self-signed certificate.

Because the app executable lives inside the NSIS installer and SignPath cannot
unpack an NSIS binary, the workflow signs in two passes: build `win-unpacked`
unsigned → sign the PE files inside a zip → rebuild the installer from the signed
directory → sign the installer.

Until the secrets exist the signing steps are skipped and the workflow emits an
**unsigned** installer with a warning, rather than failing. To enable it, set the
repository secret `SIGNPATH_API_TOKEN` and the variables
`SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`,
`SIGNPATH_SIGNING_POLICY_SLUG`, `SIGNPATH_APP_ARTIFACT_CONFIG_SLUG` and
`SIGNPATH_INSTALLER_ARTIFACT_CONFIG_SLUG`.

---

## Antivirus

The app's profile is deliberately quiet: no outbound network of any kind, no
telemetry, no auto-updater, no native `.node` modules, no `eval`, and it never
writes an executable or a script to disk. Every release publishes a
`SHA256SUMS.txt` so a recipient can verify a download independently of any
signature.

Two behaviours remain because they are the product, and both are upstream
features:

- **The Script menu spawns interpreters.** Only ever on an explicit user action,
  only for files the user placed in `%APPDATA%\CotEditor\Scripts`, and only
  interpreted scripts — a bare `.exe` is refused, matching upstream's
  `ScriptDescriptor`, which resolves scripts by UTType and rejects compiled
  binaries. PowerShell runs under `-ExecutionPolicy RemoteSigned`, not `Bypass`.
  `run()` also refuses any path outside the Scripts folder, so the IPC surface is
  not a general-purpose execute primitive.
- **The `cot` CLI opens a named pipe** (`\\.\pipe\coteditor-cli-<user>`) at
  startup. It is a per-user local pipe, not a network socket — no port is bound
  and no firewall prompt appears.

### If an engine flags a release anyway

Heuristics misfire, and nothing in a build can prevent it — quarantine is the
engine's decision, not the application's. The remedy is a false-positive report,
which is a per-release process:

- **Microsoft Defender** — submit the file at
  <https://www.microsoft.com/en-us/wdsi/filesubmission> as a *software developer*,
  choosing "incorrectly detected".
- **Other vendors** — each maintains an equivalent submission form.

Include: the product name and version, the publisher, the SHA-256 from
`SHA256SUMS.txt`, the source repository URL, and a note that the binary is an
Electron application whose Script menu intentionally launches user-supplied
scripts.

A signed build with a consistent publisher is what makes these reports stick and
what stops the next release being flagged again, which is the practical argument
for a CA certificate even though it cannot promise anything on its own.
