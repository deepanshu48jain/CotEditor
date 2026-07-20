# File and Folder Lifecycle: Upstream Comparison

The official [CotEditor repository](https://github.com/coteditor/CotEditor) is a Cocoa `NSDocument` app: a file is a `Document`, while an opened folder is a separate `DirectoryDocument` with its own window, sidebar, and current child file. It does not use a global sidebar session. [README](https://github.com/coteditor/CotEditor/blob/main/README.md), [DirectoryDocument](https://github.com/coteditor/CotEditor/blob/main/CotEditor/Sources/Document/DirectoryDocument.swift)

| Behavior | Official CotEditor | This Windows port |
| --- | --- | --- |
| Open a file normally | `NSDocumentController` opens it, reuses the empty transient document window where appropriate, and relies on Cocoa to recognize an already-open file. | Reuses the live document in the same window, or focuses its owning window; duplicate document records are not created. |
| Open a folder | Creates a `DirectoryDocument` in its own window; it owns the sidebar and files opened within it. | Opens the folder in its own Electron window (a document window that boots straight into the folder). The sidebar and files opened from it belong to that window. |
| Open a file from a folder | If already open in that folder, focuses it; if open elsewhere, shows an "already open in another window" error; otherwise makes it the folder window's current file. | Records exact folder ownership. It focuses an existing child of that folder and rejects a file already owned elsewhere. |
| Switch files in a folder | Swaps the folder window's content to the selected child document. It automatically disposes clean, inactive child documents; edited ones stay tracked. | Releases clean, inactive folder-owned documents when the active file changes; edited ones remain open. |
| Close a folder | There is no separate menu command: closing the folder's window prompts for every edited child document, then closes every child document. | Same: no Close Folder command. Closing the folder's window ends the browsing session; its tabs (including edited children) go through the standard window-close save prompts. |
| Close a file | Cocoa handles file-document close/save prompts. In a folder window, inactive clean child documents are also released automatically. | Explicit tab close prompts Save/Cancel/Don't Save, clears watcher/autosave/session state. |

## Upstream behavior

- The file open panel can choose directories; opening a directory delegates to Cocoa's normal document opening, yielding `DirectoryDocument`. For files, the controller checks likely-binary types and large files, supports concurrent opening, and can replace the empty startup document rather than adding another window. [DocumentController](https://github.com/coteditor/CotEditor/blob/main/CotEditor/Sources/Document/DocumentController.swift)
- Within a folder, upstream prevents duplicate ownership: the same file focuses if already owned by that folder, while a file owned elsewhere produces an error and brings its existing window forward. [DirectoryDocument](https://github.com/coteditor/CotEditor/blob/main/CotEditor/Sources/Document/DirectoryDocument.swift)
- On folder-window close, upstream calls `canClose()` on each edited child one by one; only after they all permit closing does the folder close and then close its children. [DirectoryDocument](https://github.com/coteditor/CotEditor/blob/main/CotEditor/Sources/Document/DirectoryDocument.swift)
- Folder operations are coordinated with macOS file coordination. Trashing a folder/file first identifies all open child documents under it, closes them, then removes the node. [DirectoryDocument](https://github.com/coteditor/CotEditor/blob/main/CotEditor/Sources/Document/DirectoryDocument.swift)

## Implemented alignment

1. A saved path has one live document record. Reopening it focuses the existing document rather than creating a duplicate tab.
2. Folder-owned documents carry an explicit folder-root association. Closing a folder no longer relies on prefix matching, so aliases and unrelated similarly named paths cannot be accidentally included or excluded.
3. Activating another file releases clean, inactive folder children; edited children are retained until the user resolves their changes.
4. Rename updates the paths and watchers of affected open documents. Trash first gives the renderer its normal Save/Cancel/Don't Save flow, then closes any affected document records still present.
5. Folder children cannot use Save As to escape their owning folder, matching `DirectoryDocument`'s restriction.

## Window model

Like macOS CotEditor, a folder opens in its own window and is dismissed by closing that window — there is no Close Folder command. Opening a folder (File > Open Folder) spawns a dedicated folder window; standalone documents stay in their own document window(s). Because closing a window does not quit while another window is open, the folder window can be closed without ending the app, and the folder does not reappear.

At launch, a folder that was open at the previous quit is restored as its own window (gated by "Reopen windows from last session"). Only a folder window open *at quit* is remembered: the saved root is recomputed from the live folder sessions when the app quits, so a folder the user closed earlier does not come back. Session-document restore is once-only, so the folder window and any document window never contend for the restored tabs.

Document ownership, close prompts, duplicate prevention, clean-child release, and filesystem-operation behavior all follow the upstream lifecycle within this model.
