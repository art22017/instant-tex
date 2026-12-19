# Rust local autocomplete

`src-tauri/src/autocomplete.rs` runs quantized Qwen2 inference inside the application with Candle. No Python, Node, subprocess, HTTP server or model download is used.

Dependencies (integration owner manages Cargo.toml): candle-core 0.9.1, candle-transformers 0.9.1, tokenizers 0.21 with default features disabled and onig enabled, serde with derive, serde_json.

Construct `Arc<Autocomplete>` with the existing `%APPDATA%/InstantTeX/autocomplete` root. Public methods: `new(PathBuf) -> Self`, `status() -> Status`, `configure(Config) -> Result<Status,String>`, `start()/stop() -> Result<Status,String>`, `cancel()`, `complete(Input) -> Result<Completion,String>`. Run start, stop and complete on blocking workers; cancellation and status remain responsive during generation. All response/config fields serialize using camelCase. Input has prefix and suffix strings.

The settings view uses `autocomplete-status.assetReadiness` to check for the local model and matching tokenizer. It checks file metadata only, not contents or hardware compatibility. Adding the files to the model folder makes Start available on the next check; the app does not download the files or start the model automatically.

Required files: qwen-base-q4_k_m.gguf (Qwen2.5-Coder 1.5B Base) and matching tokenizer.json, either in root or ov-int4/. Both were located on the development machine. CPU is supported. Intel GPU selection reports an explicit unsupported error. NPU is excluded from the rewrite. No OpenVINO runtime is loaded; the legacy ov-int4 directory is searched only for a compatible tokenizer JSON.

Preserved: settings, FIM prompt, deterministic greedy generation, 8–128 token cap, latest-request cancellation, lifecycle epochs, stop-token filtering, blank-paragraph trimming, suffix overlap removal, timing. Prompts retain recent prefix and initial suffix and fit the 4096-token budget. Cancellation/deadline are cooperative between forward passes: an individual CPU prefill cannot be interrupted. Every request begins at position zero, resetting the model KV cache. No persistent cross-request prompt cache.

Smoke entry point: `cargo run --release --example autocomplete_smoke` from src-tauri. It uses existing local weights and prints generated text and timing. Compilation requires the Windows Rust native build prerequisites and crates.io access.


Verified on 2026-11-27: release smoke compiled successfully using Candle 0.9.2 / tokenizers 0.21.4 and existing 986048000-byte GGUF. Actual completion: ' 100 and their product is'; elapsed 35716 ms, 0.224 generated tokens/s for eight tokens. This is functional CPU inference, but observed latency is too slow for responsive inline typing on this machine. No Python/Node process is involved.

Performance investigation: the default Candle 0.9.2 quantized CPU path selects AVX2 using compile-time target features, not runtime detection. Generic release builds therefore use scalar quantized dot products. On this Core Ultra 5 125H (18 logical processors), four-thread portable repeated requests measured 13.9/15.1/13.5 seconds for eight generated tokens; build contention materially affects these numbers. Do not interpret tokensPerSecond as decode-only throughput: it includes prefill.

An isolated benchmark manifest is in autocomplete-bench. In PowerShell, set `$env:RUSTFLAGS='-C target-cpu=x86-64-v3'`, then `cargo build --release --manifest-path autocomplete-bench/Cargo.toml --target-dir autocomplete-bench/target-avx2`. This executable requires an x86-64-v3-capable CPU and is NOT a portable replacement. Set `RAYON_NUM_THREADS` before launching to compare thread counts. Set `INSTANT_TEX_AUTOCOMPLETE_PROFILE=1` for per-forward timing on stderr (no prompt text logged). The smoke runs three requests using one loaded model.

AVX2 follow-up on 2026-11-28: standalone x86-64-v3 release compiled successfully. Three four-thread requests all exceeded the cooperative 60-second deadline and returned empty completions. The 26-token prefill took 48203 / 56624 / 52064 ms; individual decode forwards took 1702–4103 ms. Host suspension was observed during the broader build session, so these are observed wall-clock results, not a controlled hardware throughput claim. Nevertheless this run does NOT establish a useful autocomplete speedup. No production target flags or thread defaults were changed. The current Candle implementation remains functionally verified but unsuitable for responsive autocomplete at the observed latency. Timeout responses use the existing empty-completion contract and zero timing fields; profile stderr provides actual forward durations.

GPU implementation: native Rust `infr-llama` + `infr-vulkan`, pinned Git commit 0467360f11041579644908d95f4e4ad7ff7ef9b4, MIT license (AUTOCOMPLETE-INFR-LICENSE.txt). Intel hardware is preferred; other discrete/integrated Vulkan GPUs are eligible. Session-reported adapterName, backend, executionDevice and fallbackUsed expose actual placement. GPU errors propagate; no CPU fallback. No Python, Node, OpenVINO, NPU, llama.cpp or C++ inference engine is loaded. GPU timing validation is pending until the smoke completes.

Build prerequisite: add `build-tools/shaderc/bin` to PATH before Cargo. This is the official Google shaderc standalone Windows VS2022 compiler, used only to compile GLSL to embedded SPIR-V at build time. It is not required by the shipped executable. `build-tools/shaderc/SOURCE` and SHA256SUMS record download provenance; tools/research clones must not be bundled. Set `AUTOCOMPLETE_DEVICE=gpu` when running the smoke example; its initial JSON reports the actual adapter before generation.

## Intel Arc GPU verification

The Rust `infr` Vulkan backend successfully loaded the existing Qwen2.5-Coder GGUF on Intel(R) Arc(TM) Graphics. Status reported `executionDevice=gpu`, `backend=Vulkan/infr`, `fallbackUsed=false`. Load: 1995 ms. Three identical eight-token completion requests took 12126, 447 and 378 ms (0.66, 17.87 and 21.15 tokens/s including request processing). Repeated identical prompts may benefit from session caches; these are not measurements of arbitrary new-context latency. Output: ` 100. The first number`.

GPU uses Rust + Vulkan shaders, no Python, OpenVINO, NPU or llama.cpp runtime. Build requires `glslc` on PATH; this machine has the verified official shaderc compiler in `build-tools/shaderc/bin`. Compiler download provenance is retained there. The compiler is build-only, not bundled.
