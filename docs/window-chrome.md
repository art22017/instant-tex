# Desktop title bar and keyboard menus

Document tabs, the layout and preview controls, and local PDF compilation share a single row. **F10** or **Alt+F** opens the app menu. **Alt+V** takes you to its Workspace panels: Project (**Alt+1**), Structure (**Alt+7**) and Problems (**Alt+6**). The separate Navigate group holds document-body and follow commands; Assistance holds the optional suggestion settings and ChatGPT. **Alt+L** opens Editor layout. These shortcuts work with a Russian or English keyboard layout. In the menu use Up/Down, Home/End, type a label or press Enter. Esc returns focus to the original editor or button. Dialogs keep their own Escape and focus behavior.

**Compile PDF** and **F5** run local LaTeX without switching from Instant to PDF. The adjacent arrow opens PDF build details, one-build package downloads, and export. Neither typing nor scrolling starts a PDF build. The central editing surface remains a continuous Instant document: text scrolls beneath the one frosted title bar, not beneath a second toolbar or a simulated page header. The editor and output follow the same workspace theme. This does not change the PDF saved to disk. Set Frost to zero in **Appearance** for an opaque bar. The app also uses a solid header when reduced transparency or forced colors are active.

Windows and Linux desktop builds start with their normal system frame. The local main window switches to a compact title bar only after successfully probing the required Tauri window APIs and wiring up its controls. Drag empty space in the bar, double-click it to maximize/restore, or grab a window edge to resize. **Appearance → Window → System frame** restores OS controls, and that choice persists locally. The compact close button sends the current document dirty state first and uses `Window.close()`, which follows the same `CloseRequested`/save path as the OS close command. It never uses a force-close or a browser close fallback.

Unprivileged web pages, other webviews, macOS or a browser preview keep their system frame and get no fake window buttons. The Tauri capability applies only to local `main` on Windows/Linux and grants no remote origins or destroy operation. A WebView2 or compositor-specific effect (Snap Layouts, edge behavior, native dialogs) still needs observation on that platform.

## Checks

```
npm ci && npm run build
node --test tests/shell-platform.test.js
python tests/window_chrome_ui.py --chromium /path/to/chromium --screenshots /tmp/instant-tex-screens
```

The optional smoke uses Python Playwright and a Chromium executable; it serves only the built frontend on loopback and exits. Browser-only cases run without a bridge. Other cases use a deliberately labelled, synthetic Tauri IPC boundary, including rejection and unsaved-state paths; these aren't an installed native-window test.

Pass `--tauri-sdk /path/to/tauri-2.12.7/scripts/bundle.global.js` to exercise the actual pinned JavaScript SDK over a raw IPC fixture restricted to this capability, rather than mocking its high-level methods.

The preview-only layout (`Ctrl+Shift+F`) can be left with Esc. If a menu or chat is open, the first Esc closes the overlay; the next returns to the editing layout without changing the selected compile mode. Dialogs suppress global document shortcuts until dismissed.

In split view, drag the three-mark grip between the panes to change their widths. The scrollbars beside it only scroll. From the keyboard, focus **Editor width** and use Left or Right; Enter restores the automatic split.

Open the left navigator with **Project** or **Structure** in Workspace. Once it is open, switch views directly using its two tabs. Left and Right switch between those focused tabs; Esc or the sidebar close icon tucks the navigator away again.

## Unsaved documents and closing

A dot beside the close button marks an unsaved file. The close button stays visible and in the same position while you edit.

On the standard native close prompt, **Yes** saves each changed tab, starting with the active tab only if it is dirty, and then exits. A clean tab is never saved in place of dirty background work. **No** exits without another save of project files; **Cancel** leaves the editor open. Cancelling a later native Save As, a write conflict, a changed draft, a failed write or a failed session flush stops the exit. Earlier successful saves are kept. A ten-minute expired save request cannot authorize more writes or a later close.

Targeted checks: `python tests/close_dirty_tabs_ui.py --chromium /path/to/chromium` exercises the real production editor with synthetic file-dialog/IPC responses. `rustc --edition 2021 --test src-tauri/src/close_save.rs -o /tmp/close-gate-test && /tmp/close-gate-test` verifies the native receipt state machine. These checks do not claim an interactive Windows confirmation dialog or a real disk write.
