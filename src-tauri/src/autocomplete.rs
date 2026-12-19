#[path = "autocomplete_assets.rs"]
mod assets;
#[path = "autocomplete_gpu.rs"]
mod gpu;
use candle_core::{quantized::gguf_file, Device, Tensor};
use candle_transformers::models::quantized_qwen2::ModelWeights;
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};
use tokenizers::Tokenizer;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub device: String,
    pub max_tokens: usize,
    #[serde(default)]
    pub inline_middle: bool,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            device: "cpu".into(),
            max_tokens: 32,
            inline_middle: false,
        }
    }
}
#[derive(Deserialize)]
pub struct Input {
    pub prefix: String,
    pub suffix: String,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub supported: bool,
    pub adapter_name: Option<String>,
    pub backend: Option<String>,
    pub execution_device: Option<String>,
    pub fallback_used: bool,
    #[serde(flatten)]
    pub config: Config,
    pub device_name: String,
    pub phase: String,
    pub error: Option<String>,
    pub load_ms: Option<u128>,
    pub root: PathBuf,
    pub pid: Option<u32>,
    pub epoch: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    asset_readiness: Option<assets::AssetReadiness>,
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Completion {
    pub text: String,
    pub elapsed_ms: u128,
    pub tokens_per_second: f64,
}
struct Engine {
    model: Option<ModelWeights>,
    gpu: Option<gpu::GpuEngine>,
    tokenizer: Tokenizer,
}
pub struct Autocomplete {
    status: Mutex<Status>,
    engine: Mutex<Option<Engine>>,
    generation: AtomicU64,
    cancel_gpu: Mutex<Arc<AtomicBool>>,
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
impl Autocomplete {
    pub fn new(root: PathBuf) -> Self {
        let config = std::fs::read(root.join("settings.json"))
            .ok()
            .and_then(|s| serde_json::from_slice::<Config>(&s).ok())
            .filter(|c| validate(c).is_ok())
            .unwrap_or_default();
        Self {
            status: Mutex::new(Status {
                supported: true,
                adapter_name: None,
                backend: None,
                execution_device: None,
                fallback_used: false,
                device_name: device_name(&config.device).into(),
                config,
                phase: "off".into(),
                error: None,
                load_ms: None,
                root,
                pid: None,
                epoch: 0,
                asset_readiness: None,
            }),
            engine: Mutex::new(None),
            generation: AtomicU64::new(0),
            cancel_gpu: Mutex::new(Arc::new(AtomicBool::new(false))),
        }
    }
    pub fn status(&self) -> Status {
        let mut status = self.status.lock().unwrap().clone();
        status.asset_readiness = Some(assets::probe(&status.root));
        status
    }
    pub fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.cancel_gpu
            .lock()
            .unwrap()
            .store(true, Ordering::SeqCst);
    }
    pub fn configure(&self, config: Config) -> Result<Status, String> {
        validate(&config)?;
        let mut s = self.status.lock().map_err(err)?;
        if s.phase != "off" && s.phase != "error" && s.config.device != config.device {
            return Err("Stop the model before changing device".into());
        }
        std::fs::create_dir_all(&s.root).map_err(err)?;
        std::fs::write(
            s.root.join("settings.json"),
            serde_json::to_vec_pretty(&config).map_err(err)?,
        )
        .map_err(err)?;
        s.device_name = device_name(&config.device).into();
        s.config = config;
        self.cancel();
        Ok(s.clone())
    }
    pub fn start(&self) -> Result<Status, String> {
        let (root, epoch, device) = {
            let mut s = self.status.lock().map_err(err)?;
            if s.phase != "off" && s.phase != "error" {
                return Err("Model already started or busy".into());
            }
            s.epoch += 1;
            s.adapter_name = None;
            s.backend = None;
            s.execution_device = None;
            s.phase = "starting".into();
            s.error = None;
            (s.root.clone(), s.epoch, s.config.device.clone())
        };
        let started = Instant::now();
        let result = (|| -> Result<Engine, String> {
            let gpu = if device == "gpu" {
                Some(gpu::GpuEngine::load(&root)?)
            } else {
                None
            };
            let model = if gpu.is_none() {
                let mut file =
                    std::fs::File::open(assets::model_path(&root)).map_err(err)?;
                let content = gguf_file::Content::read(&mut file).map_err(err)?;
                let model =
                    ModelWeights::from_gguf(content, &mut file, &Device::Cpu).map_err(err)?;
                Some(model)
            } else {
                None
            };
            let tokenizer_path = assets::tokenizer_path(&root)
                .ok_or("Place the matching Qwen2.5-Coder tokenizer.json in the model folder")?;
            let tokenizer = Tokenizer::from_file(tokenizer_path).map_err(err)?;
            Ok(Engine {
                model,
                tokenizer,
                gpu,
            })
        })();
        let mut engine = self.engine.lock().map_err(err)?;
        let mut s = self.status.lock().map_err(err)?;
        if s.epoch != epoch {
            return Ok(s.clone());
        }
        match result {
            Ok(e) => {
                s.adapter_name = e.gpu.as_ref().map(|g| g.adapter_name.clone());
                s.backend = Some(
                    if e.gpu.is_some() {
                        "Vulkan/infr"
                    } else {
                        "Candle"
                    }
                    .into(),
                );
                s.execution_device = Some(device);
                *engine = Some(e);
                s.phase = "on".into();
                s.load_ms = Some(started.elapsed().as_millis());
            }
            Err(e) => {
                s.phase = "error".into();
                s.error = Some(e.clone());
                return Err(e);
            }
        }
        Ok(s.clone())
    }
    pub fn stop(&self) -> Result<Status, String> {
        self.cancel();
        {
            let mut s = self.status.lock().map_err(err)?;
            s.epoch += 1;
            s.phase = "stopping".into();
        }
        *self.engine.lock().map_err(err)? = None;
        let mut s = self.status.lock().map_err(err)?;
        s.adapter_name = None;
        s.backend = None;
        s.execution_device = None;
        s.phase = "off".into();
        s.error = None;
        s.load_ms = None;
        Ok(s.clone())
    }
    pub fn complete(&self, input: Input) -> Result<Completion, String> {
        if input.prefix.encode_utf16().count() + input.suffix.encode_utf16().count() > 100000 {
            return Err("Autocomplete input exceeds 100000 characters".into());
        }
        let state = self.status();
        if state.phase != "on" {
            return Ok(Completion::default());
        }
        let ticket = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let started = Instant::now();
        let mut guard = self.engine.lock().map_err(err)?;
        if self.generation.load(Ordering::SeqCst) != ticket {
            return Ok(Completion::default());
        }
        let Some(engine) = guard.as_mut() else {
            return Ok(Completion::default());
        };
        let prefix: String = input
            .prefix
            .chars()
            .rev()
            .take(5000)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        let suffix: String = input.suffix.chars().take(1500).collect();
        if let Some(gpu) = engine.gpu.as_mut() {
            let cancel = Arc::new(AtomicBool::new(false));
            *self.cancel_gpu.lock().map_err(err)? = cancel.clone();
            let prompt = format!("<|fim_prefix|>{prefix}<|fim_suffix|>{suffix}<|fim_middle|>");
            let (text, n) = gpu.complete(&prompt, state.config.max_tokens, cancel)?;
            if self.generation.load(Ordering::SeqCst) != ticket {
                return Ok(Completion::default());
            }
            return Ok(Completion {
                text: clean_completion(&text, &suffix),
                elapsed_ms: started.elapsed().as_millis(),
                tokens_per_second: n as f64 / started.elapsed().as_secs_f64().max(0.000001),
            });
        }
        let encode = |s: &str| {
            engine
                .tokenizer
                .encode(s, false)
                .map(|e| e.get_ids().to_vec())
                .map_err(err)
        };
        let mut pre = encode(&prefix)?;
        let mut suf = encode(&suffix)?;
        suf.truncate(1024);
        let budget = 4096 - state.config.max_tokens - suf.len() - 3;
        if pre.len() > budget {
            pre = pre[pre.len() - budget..].to_vec();
        }
        let special = |s: &str| {
            engine
                .tokenizer
                .token_to_id(s)
                .ok_or_else(|| format!("Tokenizer missing {s}"))
        };
        let mut ids = vec![special("<|fim_prefix|>")?];
        ids.extend(pre);
        ids.push(special("<|fim_suffix|>")?);
        ids.extend(suf);
        ids.push(special("<|fim_middle|>")?);
        let mut generated = Vec::new();
        let mut pos = 0;
        for _ in 0..state.config.max_tokens {
            if self.generation.load(Ordering::SeqCst) != ticket || started.elapsed().as_secs() >= 60
            {
                return Ok(Completion::default());
            }
            let tensor = Tensor::new(ids.as_slice(), &Device::Cpu)
                .and_then(|t| t.unsqueeze(0))
                .map_err(err)?;
            let forward_started = Instant::now();
            let logits = engine
                .model
                .as_mut()
                .ok_or("CPU model missing")?
                .forward(&tensor, pos)
                .map_err(err)?;
            if std::env::var_os("INSTANT_TEX_AUTOCOMPLETE_PROFILE").is_some() {
                eprintln!(
                    "autocomplete forward: position={pos} input_tokens={} elapsed_ms={}",
                    ids.len(),
                    forward_started.elapsed().as_millis()
                );
            }
            pos += ids.len();
            let next = logits
                .squeeze(0)
                .and_then(|t| t.argmax(0))
                .and_then(|t| t.to_scalar::<u32>())
                .map_err(err)?;
            if STOPS
                .iter()
                .any(|s| engine.tokenizer.token_to_id(s) == Some(next))
            {
                break;
            }
            generated.push(next);
            ids = vec![next];
        }
        if self.generation.load(Ordering::SeqCst) != ticket {
            return Ok(Completion::default());
        }
        let text = clean_completion(
            &engine.tokenizer.decode(&generated, true).map_err(err)?,
            &suffix,
        );
        Ok(Completion {
            text,
            elapsed_ms: started.elapsed().as_millis(),
            tokens_per_second: generated.len() as f64
                / started.elapsed().as_secs_f64().max(0.000001),
        })
    }
}
const STOPS: &[&str] = &[
    "<|endoftext|>",
    "<|fim_pad|>",
    "<|file_sep|>",
    "<|fim_prefix|>",
    "<|fim_suffix|>",
    "<|fim_middle|>",
    "<|im_end|>",
];
fn validate(c: &Config) -> Result<(), String> {
    if !["cpu", "gpu"].contains(&c.device.as_str()) || !(8..=128).contains(&c.max_tokens) {
        Err("Invalid device or maxTokens (8..128)".into())
    } else {
        Ok(())
    }
}
fn device_name(d: &str) -> &str {
    match d {
        "gpu" => "Intel GPU (Vulkan)",

        _ => "CPU (Candle)",
    }
}
pub fn clean_completion(text: &str, suffix: &str) -> String {
    let mut text = text.to_owned();
    for stop in STOPS {
        if let Some(i) = text.find(stop) {
            text.truncate(i);
        }
    }
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        if offset > 0 && line.ends_with('\n') && line.trim().is_empty() {
            text.truncate(offset - 1);
            break;
        }
        offset += line.len();
    }
    let overlap = suffix
        .char_indices()
        .map(|(i, _)| i)
        .chain(std::iter::once(suffix.len()))
        .filter(|&i| i <= text.len() && text.ends_with(&suffix[..i]))
        .max()
        .unwrap_or(0);
    text.truncate(text.len() - overlap);
    text
}
