# Writing and compiling

**Instant** redraws supported document blocks with KaTeX as you edit. It is not a LaTeX engine, and doesn't run the preamble. The live preview is one continuous flow, with no page model; TeX page breaks take effect only in the compiled PDF. In the Windows desktop app, open the main menu and choose **Export Instant preview** to print the continuous preview to PDF, save it as a PNG, or copy it as an image. None of these commands compiles LaTeX.

**Compile PDF** (or **F5**) typesets a snapshot of the current tab with the selected engine (detected automatically until you choose one), including supported imported images and `.bib` resources. Source files do not need to be saved and are never overwritten. The explicit command leaves the current view intact. Choose **PDF** in the title bar to read the output. Open the zoom menu in the title bar to go to a page, adjust zoom with −/+ or a percentage, or fit the width. Choose **Save compiled PDF** in the export menu to choose a destination. The on-screen PDF follows the workspace theme; the file saved to disk keeps the compiler's original bytes and colors.

The paged reader uses a bundled Mozilla PDF.js worker on demand. It accepts the last build's bytes (up to 16 MiB), not a path or URL; larger PDFs up to 32 MiB can still be saved. Editing the source or changing an attachment invalidates that tab's old result; saved files and other tabs' matching builds remain untouched. Completed results live only in a bounded in-memory cache (up to four outputs or 64 MiB total). A missing package, invalid document or interrupted run is never presented as success. Find diagnostics and the compiler log under **Menu → Tool windows → Problems**. Builds require a complete LaTeX document with `\documentclass` and `\begin{document}`; `.itex` files use their source and supported attachments, not their outer JSON. Relative `\input` files outside that snapshot are not automatically imported.

* Use **Compile PDF ▾ → Compiler settings…** to select Tectonic, XeLaTeX, LuaLaTeX, or pdfLaTeX. The app looks for supported installed engines or accepts an absolute local path. **Browse** picks a file and **Apply** saves the choice without compiling. Install the engine separately. A new profile checks for Tectonic, XeLaTeX and pdfLaTeX in that order. An unavailable choice is reported rather than silently replaced. Use external engines only with trusted documents; the safeguards are not an OS sandbox.
* **Compile PDF** and **F5** use only local TeX packages. One-build package downloads are available only in Tectonic. With package downloads off, the app explicitly supplies a local bundle; it does not rely on Tectonic’s `--only-cached` flag, which can still contact a server for an index. A cold cache stops before Tectonic starts. **PDF build details** shows engine status and the current result. **Compile with downloads…** opens a separate confirmation from the export menu or a missing-package result. A build gets network permission only if **Download and compile** is chosen; it applies just to the shown document and this build. F5 remains offline. The source stays on the machine, but a package server may see the requested package names when downloads are allowed.
* For air-gapped work, point `INSTANT_TEX_OFFLINE_BUNDLE` at an installed local `.ttb`, `.zip`, or unpacked directory with its original `SHA256SUM`. Otherwise the app respects a simple Tectonic `[[default_bundles]]` / `url` configuration, including a local file or a specifically matched classic itar cache; without configuration it looks for the pinned engine’s default v33 cache. A temporary copy gives the compiler a local bundle provider; no remote index or freshness check is necessary. Cache/config files are not rewritten. Unsupported configurations, nested cache formats, unreadable packages, or caches larger than the staging limits (512 MiB / 32,768 files) require specifying a local bundle; the app never silently uses a different bundle. This is a package-fetch boundary, **not an OS network sandbox** for a compromised third-party executable.
* Tectonic always uses [`--untrusted`](https://tectonic-typesetting.github.io/book/latest/ref/v1cli.html), without shell escape or custom command switches from the document. This is engine hardening, not an OS sandbox; only compile documents you trust. Builds stage validated attachments in a fresh temporary directory and delete it afterwards. One active process, a 120-second offline/360-second download-enabled limit, a 32 MiB PDF limit and a bounded diagnostic tail keep a mistaken build from accumulating jobs. **Stop** cancels and reaps the process. Only a native save dialog can choose an output path. No arbitrary path or network URL is accepted from the preview.
* **New document** includes four Russian-language university study starters: mathematical analysis, analytic geometry, experimental physics, and discrete mathematics. They are editable examples, not official institute forms. The physics data are explicitly synthetic. The Unicode preamble prefers a local CMU Serif, Times New Roman, Liberation Serif, or DejaVu Serif; these examples also declare a pdfLaTeX/T2A fallback when used outside the app.

## Reproduce the smoke test

Install the project's npm dependencies, stable `rustc`, Tectonic and Poppler (`pdftotext`) on the test machine. Run `node tests/compile-smoke.mjs --warm` once if needed to populate the package cache **using just the included synthetic examples**, then `node tests/compile-smoke.mjs` to verify offline. The harness builds the same native runner used by Tauri, checks every nonempty starter through both the Instant renderer and the real PDF engine, extracts Russian text, verifies a multipass reference, compiler errors, cancellation and timeout. PDF evidence is saved if you set `INSTANT_TEX_TEST_OUTPUT` to a directory. This does not by itself test a Windows installer or a native save dialog. A bare F5 in a different dialog or during an active build does not enqueue another build or reload the desktop workspace. F5 never grants permission to download missing packages.

`python tests/compile-viewer.py` checks a production frontend build in local Chromium, through an explicit test IPC adapter to that same real Rust runner. It also checks that the live editor, caret and Instant preview are never replaced, then exercises on-demand rendering of two actual PDF pages, pixel content, extracted text, tab/source invalidation, an unavailable engine and worker teardown with zero external browser requests. Requires Python Playwright and Chromium (`CHROMIUM` optionally sets the binary); `INSTANT_TEX_BROWSER_EVIDENCE` saves screenshots. It does not test an OS save dialog.

For validation of the **actual native input and job state** without unrelated GPU/UI dependencies, run `cargo test --locked --manifest-path tests/native-staging/Cargo.toml`. Set `INSTANT_TEX_STAGING_LIVE=warm` on a first run or `offline` on the next; the extra check requires `pdfimages` and `pdftotext`. It compiles an actual PNG with spaces and Cyrillic in its nested filename, resolves a synthetic BibTeX citation, checks the image XObject exists in the PDF, and verifies a concurrent job cannot start or publish over another. The diagnostic tail is also tested across a cut UTF-8 boundary.

To verify the package-consent boundary on Linux, `python tests/offline-bundle.py --cache /path/to/tectonic-cache` uses a local test endpoint that never forwards traffic. It verifies cold refusal before spawn, warm PDF+SyncTeX production without an index/freshness lock, a custom bundle switch and missing package without requests, and a positive control on a one-off download-enabled build.

## Selecting a PDF compiler

Open **Compile PDF ▾ → Compiler settings…** to choose an installed tool or the exact local
path to its native executable. Apply saves the choice across restarts. Opening
settings only inspects the filesystem; it does not execute programs, install
packages, change PATH, or switch compilers. A missing manually chosen executable
stays missing: replace it explicitly, or choose the detected installation.

- **Tectonic** can be placed in the local tools folder or on PATH. F5 uses
  the local bundle; allowing a download is an explicit choice for one build.
- **XeLaTeX and pdfLaTeX** use the initialized formats and packages of a local
  TeX Live or MiKTeX installation. F5 stages the same current source and assets
  as Tectonic, runs the configured executable without a shell or interactive
  input, and keeps the accepted PDF and its SyncTeX map together. Classic BibTeX
  can use a companion program in the same installation. Biber is not launched.
  On MiKTeX the build explicitly disables its package installer and write18.
  A file found during discovery is not proof its distribution has every package.
- **LuaLaTeX** asks once per saved document directory. Subdirectories require
  separate confirmation. Forget trusted folders in the PDF compiler settings.
  Unsaved drafts are trusted for the lifetime of their tab. The private build
  includes sibling TeX styles, classes, Lua modules, sources and fonts plus
  font files under `fonts/` (1024 files, 256 MiB maximum). Only compile
  trusted sources and packages. Lua can access local files. For font loading
  the engine uses restricted reads instead of paranoid reads and runs without
  `--safer`. Shell escape and Lua sockets remain disabled. The font cache
  lives inside the temporary build directory.

System TeX builds are for **trusted local documents**. Private staging, fixed
arguments, restricted environments, and disabled shell escape are not an OS
sandbox. Install missing packages or initialize formats in your TeX
distribution separately. Using Instant preview never invokes a system compiler.
