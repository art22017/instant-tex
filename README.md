# Instant TeX

A desktop LaTeX editor with document tabs, an instant preview while you write, and a separate full TeX-to-PDF build when you need the typeset result. It uses **Tauri 2 / Rust**, CodeMirror, KaTeX and Vite, not Electron or a Python backend. You do not need an AI account or model to write, get LaTeX completions, or use the instant preview.

**[Download the stable installer from GitHub Releases](https://github.com/art22017/instant-tex/releases/latest)**

## From a blank tab to a PDF

1. Open a file or start a clean, compile-ready article. **Instant** displays supported LaTeX as you type without an account or a separate engine. It is continuous, not a paginated proof.
2. The standard installer includes Tectonic for typeset PDFs. To use pdfLaTeX or XeLaTeX instead, select your installed engine in **Compiler settings** in the export menu. **Compile PDF** or **F5** compiles only the active source and its supported image/bibliography attachments, without changing the current view. Choose the PDF view in the title bar after a successful build, then **Save PDF**. **Ctrl+S** saves the source.
3. Normal compilation uses local packages. If Tectonic is missing a package, choose **Compile with downloads…** in the export menu to approve downloads for just one build. Other engines use their local TeX installation. **Menu → Tool windows → Problems** shows real compiler output. See [compilation and PDF viewing](docs/compilation.md) for details.
4. **Menu → Tool windows → Project** browses a folder you opened; it is not permission to read and compile every source in that folder. **Structure** navigates the headings of the current file.

## Installation and editing

- **Windows:** the x64 release installer updates the existing Instant TeX Tauri per-user installation. WebView2 is required; the standard Tauri installer handles a missing runtime.
- **Linux:** the release package is an amd64 `.deb` and needs glibc 2.39 or later. Use APT to install the local package and resolve its GTK 3, WebKitGTK 4.1 and other runtime libraries.
- The top-left **Menu** contains file commands, attachments and help (**F10 / Alt+F**). **Ctrl+Tab** switches to the previous document. The desktop saves a local recovery copy of tabs and drafts; use **Ctrl+S** / **Ctrl+Shift+S** to save the file you intend to share. See [window controls and keyboard navigation](docs/window-chrome.md).
- **Menu → Preferences → Appearance** applies one shared workspace color to the editor and on-screen output. Choose a light or dark accent preset, follow the OS or customize the single workspace color. Editor fonts, preview fonts, glass, grain and motion are adjustable; JetBrains Mono and CMU Serif are bundled. Appearance doesn't change the saved PDF.

## Completion and AI are separate features

- **Ctrl+Space** offers commands, environments, and references to the current document's labels or bibliography entries. It works locally **without** a model. Use the arrows to choose, Enter or Tab to insert, Tab / Shift+Tab for snippet fields, and Esc to dismiss.
- Optional **Inline suggestions** is a separate local Qwen continuation. Install `qwen-base-q4_k_m.gguf` (Qwen2.5-Coder 1.5B Base) and its matching `tokenizer.json` in the model folder opened by the app; weights are neither bundled nor automatically downloaded. CPU uses Candle; a compatible GPU can use Vulkan/infr without silently falling back to CPU. There is no NPU/OpenVINO backend. See [autocomplete notes](AUTOCOMPLETE.md).
- **Ask and Work use ChatGPT through the official Codex App Server.** The standard installer includes the pinned Codex CLI; the developer App Only package needs it installed separately. Sign in by device code and choose a model. Ask sends either your exact selection or the current document, plus completed Ask turns from the same chat and sign-in session. Work sends your request with only the exact editor selection or the current document and proposes a text revision. Compare it before applying; the source file changes only when you save. No API key, provider fallback, or shell/file tools. Model access depends on your account. See [Codex sign-in and data scope](CODEX.md).

## Development and packaging

Install Node.js 22+, stable Rust, the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) and a recent shaderc `glslc` on PATH. The Windows CI build uses MSVC; the Linux build uses WebKitGTK 4.1, GTK 3, OpenSSL, appindicator and Vulkan development packages. Frontend source is in `src/`; native source and the Rust lockfile are in `src-tauri/`.

```sh
npm ci
npm run desktop
```

The App Only Debian build uses `npm run tauri -- build --ci --bundles deb --config src-tauri/bundle-linux-app-only.json`; the alternate [per-user NSIS recipe](scripts/packaging/windows-app-only.nsi) accepts the already cross-built x64 main executable and its verified WebView2 loader. Neither recipe copies the two tool executables.

For the standard release configuration with pinned Tectonic and Codex sidecars, use the commands for the **build host**:

```sh
# Windows
python scripts/packaging/prepare-sidecars.py --platform windows
npm run tauri -- build --ci --bundles nsis --config src-tauri/bundle-windows.json

# Linux
python3 scripts/packaging/prepare-sidecars.py --platform linux
npm run tauri -- build --ci --bundles deb --config src-tauri/bundle-linux.json
```

The [GitHub Actions workflow](.github/workflows/release.yml) builds and smoke-tests Windows and Linux packages. A versioned release on main is requested separately via the checked-in release marker.

[Project license](LICENSE) · Vulkan inference uses [infr](https://github.com/kryptic-sh/infr), pinned in Cargo.toml. The [original inference notice](AUTOCOMPLETE-INFR-LICENSE.txt) and [packaged component notices](src-tauri/notices/) are retained.
