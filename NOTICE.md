# NOTICE

**CotEditor for Windows** — an unofficial Windows port of CotEditor.

This project is an independent, unofficial re-implementation for Windows of
[CotEditor](https://coteditor.com), the plain-text editor for macOS, created by
1024jp and the CotEditor Project contributors. It is not affiliated with or
endorsed by the CotEditor Project.

## Upstream material used under the Apache License, Version 2.0

- Syntax definitions (`resources/syntaxes/*.cotsyntax`), converted legacy syntax
  definitions (`resources/syntaxes-fill/`), themes (`resources/themes/*.cottheme`),
  and `resources/SyntaxMap.json` are Copyright © CotEditor Project
  (https://github.com/coteditor/CotEditor), used under the Apache License 2.0.
- Portions of the application logic (syntax highlighting pipeline, encoding
  detection, text-editing behaviors) are ports of CotEditor source code,
  Copyright © 2004-2007 nakamuxu, 2013 usami-k, 2014-2026 1024jp and the
  CotEditor Project, used under the Apache License 2.0.

CotEditor's **image resources are NOT used** in this project (they are licensed
CC BY-NC-ND 4.0 upstream and are not redistributable in derivative works). All
icons and images in this project are original or system-provided.

The names "CotEditor" and its logo are identifiers of the upstream project;
this port is clearly labeled as unofficial and claims no trademark rights.

## Bundled third-party components

See `package.json` for the full dependency list; notable runtime components:

- CodeMirror 6 — MIT License
- React — MIT License
- iconv-lite, encoding-japanese, chokidar — MIT License
- Electron — MIT License

## Bundled fonts

- Inter (https://rsms.me/inter) — SIL Open Font License 1.1
  (license text at `src/renderer/assets/fonts/LICENSE-Inter.txt`)
- Meslo LG (https://github.com/andreberg/Meslo-Font) — Apache License 2.0
