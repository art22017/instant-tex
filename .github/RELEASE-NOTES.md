# Instant TeX 1.2.0

- Type `$` for paired inline math or `$$` for display math. Wrap selected text, skip closing delimiters and remove empty pairs with Backspace. Escaped dollars, comments and verbatim text stay literal.
- LaTeX completion adds package, document, link, accent and operator shortcuts. Command dictionary entries persist across sessions.
- Search settings from one dialog with Ctrl+, or Ctrl+Alt+S. The toolbar now uses a hammer for PDF builds, zoom controls and a layout picker. Line numbers have a separate gutter and the split handle fades when idle.

- Instant remains the default, continuous LaTeX document. It has its own appearance, a reference print-width guide, natural prose wrapping, and optional source/caret following. It never needs a PDF build as you type.
- The desktop workbench uses a neutral frosted toolbar, a compact View menu, and optional Project, numbered Structure and Problems tools. A diagnostic can lead to the affected token in source; an Instant limitation is distinct from a compiler error.
- The live renderer supports the documented subset of math patterns, table rules, lists and simple declarations. It does not execute a preamble, load LaTeX packages, or calculate page breaks. See [Instant compatibility](https://github.com/art22017/instant-tex/blob/v1.2.0/docs/instant-compatibility.md).
- Compile PDF (F5) is a deliberate typesetting operation. Its separate PDF view can follow a verified SyncTeX line, and saved PDFs do not inherit presentation changes made to the viewer. Compiler settings supports Tectonic, XeLaTeX and pdfLaTeX, from detection or a local executable path. LuaLaTeX is detected but not run in this version. Tectonic can fetch packages only with explicit permission for that build; the other engines use installed packages.
- The optional Ask and Work features use the official Codex App Server with explicit ChatGPT sign-in and no paid API or alternative agent fallback.

Use the x64 Windows setup below to update the existing Instant TeX Tauri app. The Windows and Linux packages install the editor without a TeX compiler, Codex CLI, model weights or TeX packages. Instant works immediately. To build PDFs, choose an installed engine in Settings. Ask and Work require an installed native Codex CLI 0.177.3 or later and an explicit ChatGPT sign-in.
