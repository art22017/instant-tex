# Instant TeX 1.2.3

- LuaLaTeX now uses local style files, classes, Lua modules and fonts from the saved document's folder, including font files in `fonts/`.
- Trust a folder once for subsequent builds. Use **Settings → PDF compiler → Forget trusted LuaLaTeX folders** to reset. Unsaved drafts ask once per tab. Only trust sources you control, since Lua code can access local files.

Use the x64 Windows setup below to update the existing Instant TeX Tauri app. The Windows and Linux packages install the editor without a TeX compiler, Codex CLI, model weights or TeX packages. Instant works immediately. To build PDFs, choose an installed engine in Settings. Ask and Work require an installed native Codex CLI 0.177.3 or later and an explicit ChatGPT sign-in.
