# Instant TeX

LaTeX editor with live preview, document tabs, and local AI autocomplete. Version 1.0.0 uses **Tauri 2 with a Rust backend**. The interface uses CodeMirror, KaTeX, and Vite; Electron and the Python backend have been removed.

## Downloads

Get the Windows x64 installer or Linux x86_64 `.deb` from [Releases](https://github.com/art22017/instant-tex/releases). Linux packages are built on Ubuntu 24.04. Windows requires WebView2; the installer can provision it. GPU autocomplete requires a compatible Vulkan driver. Model weights are downloaded separately by the application.

## Features

- Live LaTeX preview, JetBrains Mono editor and CMU Serif document fonts.
- Independent file tabs, two new-document templates, restored sessions including drafts.
- Ctrl+Tab switches between the current and previous tab. Ctrl+S saves; Ctrl+Shift+S opens Save As.
- Rust CPU inference via Candle and Vulkan GPU inference via infr, with actual adapter status and no silent CPU fallback. No NPU/OpenVINO backend.
- Streaming OpenRouter chat and Pi Work with restricted document tools.
- File watching, conflict checks, attachments, and Windows PDF/PNG export.

## Development

Install Node.js 22+, stable Rust, [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), and a recent shaderc `glslc` compiler on PATH. Windows needs MSVC build tools. Linux needs WebKitGTK 4.1, GTK 3, OpenSSL, appindicator and Vulkan development packages; see the workflow for the complete list.

```sh
npm ci
npm run desktop
```

To build an installer:

```sh
npm run tauri -- build --bundles nsis  # Windows
npm run tauri -- build --bundles deb   # Linux
```

Frontend: `src/`. Native backend and locked Rust dependencies: `src-tauri/`. Application icons: `assets/`. Build outputs are ignored.

## Automated builds and releases

GitHub Actions builds Windows and Linux installers for main, pull requests and manual runs. A `v*` tag matching the version in package.json, Cargo.toml and tauri.conf.json publishes both installers as a GitHub Release after both builds pass. Rust/npm caches live on GitHub runners; local compilation is optional.

## Current limitations

Linux PDF/PNG export and persistent API-key storage are not implemented yet. CPU autocomplete can be slow; GPU timing depends on hardware and prompt caching. See [autocomplete notes](AUTOCOMPLETE.md). Installers are unsigned. Full GUI/export parity with the former Electron application has not been established.

Pi integration uses [pi-rust](https://github.com/yannelli/pi-rust); Vulkan inference uses [infr](https://github.com/kryptic-sh/infr). Both are pinned in Cargo.toml. Third-party notices are retained in AUTOCOMPLETE-INFR-LICENSE.txt.
