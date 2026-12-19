#!/usr/bin/env bash
# Linux -> unsigned, current-user Windows 10/11 x64 installer. Does not upload/publish.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
for tool in node npm python3 cargo rustc glslc x86_64-w64-mingw32-clang x86_64-w64-mingw32-clang++ llvm-ar makensis; do command -v "$tool" >/dev/null || { echo "Missing: $tool" >&2; exit 1; }; done
# Install explicitly beforehand: rustup target add x86_64-pc-windows-gnullvm.
# Use LLVM-MinGW *UCRT*. MSVCRT distributions intentionally aren't supported.
target=x86_64-pc-windows-gnullvm
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-"$root/src-tauri/target"}
mkdir -p "$CARGO_TARGET_DIR" "$root/release"; CARGO_TARGET_DIR=$(cd "$CARGO_TARGET_DIR" && pwd); export CARGO_TARGET_DIR
export CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_LINKER=x86_64-w64-mingw32-clang
export CC_x86_64_pc_windows_gnullvm=x86_64-w64-mingw32-clang CXX_x86_64_pc_windows_gnullvm=x86_64-w64-mingw32-clang++ AR_x86_64_pc_windows_gnullvm=llvm-ar
export INSTANT_TEX_BUILD_REV=${INSTANT_TEX_BUILD_REV:-$(git rev-parse --verify HEAD 2>/dev/null || printf source-archive)}
# No caller paths in Rust diagnostics shipped in release binaries.
sep=$'\037'; export CARGO_ENCODED_RUSTFLAGS="-Cdebuginfo=0${sep}--remap-path-prefix=$root=/src/instant-tex${sep}--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/deps/cargo${sep}--remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/deps/rustup${sep}--remap-path-prefix=$CARGO_TARGET_DIR=/build/target"
python3 scripts/packaging/prepare-sidecars.py --platform windows
npm ci && npm run build
cargo build --manifest-path src-tauri/Cargo.toml --release --locked --target "$target"
bindir="$CARGO_TARGET_DIR/$target/release"; test -s "$bindir/instant-tex-tauri.exe" && test -s "$bindir/WebView2Loader.dll"
out="${INSTANT_TEX_INSTALLER:-$root/release/Instant-TeX-1.1.1-windows-x64-setup.exe}"
makensis -V3 "-DROOT=$root" "-DBIN=$bindir" "-DOUTPUT=$out" scripts/packaging/windows-review.nsi
sha256sum "$out"
