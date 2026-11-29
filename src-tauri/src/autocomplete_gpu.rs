//! Native Rust Vulkan Qwen2 backend. No subprocess or CPU fallback.
use infr_llama::sampling::{RequestCtx, RequestSampling};
use infr_llama::seam::model::DenseVulkanSession;
use infr_llama::{EngineConfig, SeamModel};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
pub struct GpuEngine {
    model: SeamModel,
    session: DenseVulkanSession,
    pub adapter_name: String,
}
impl GpuEngine {
    pub fn load(root: &Path) -> Result<Self, String> {
        let cfg = Arc::new(EngineConfig::load_from_layers(&[]));
        let devices =
            infr_vulkan::VulkanBackend::enumerate_devices(&cfg).map_err(|e| e.to_string())?;
        let adapter = devices
            .iter()
            .find(|d| d.name.to_lowercase().contains("intel"))
            .or_else(|| {
                devices
                    .iter()
                    .find(|d| matches!(d.device_type,"discrete"|"integrated"))
            })
            .ok_or("No hardware Vulkan adapter found; no CPU fallback was used")?;
        let tokenizer = [
            root.join("tokenizer.json"),
            root.join("ov-int4/tokenizer.json"),
        ]
        .into_iter()
        .find(|p| p.is_file());
        let model = SeamModel::load_with(
            &root.join("qwen-base-q4_k_m.gguf"),
            tokenizer.as_deref(),
            cfg,
        )
        .map_err(|e| e.to_string())?;
        let session = model
            .vulkan_session_on(Some(adapter.index), 4096)
            .map_err(|e| e.to_string())?;
        let adapter_name = session.device_name();
        Ok(Self {
            model,
            session,
            adapter_name,
        })
    }
    pub fn complete(
        &mut self,
        prompt: &str,
        max_tokens: usize,
        cancel: Arc<AtomicBool>,
    ) -> Result<(String, usize), String> {
        let (deadline_done, deadline_wait) = std::sync::mpsc::channel::<()>();
        let timeout_cancel = cancel.clone();
        let deadline = std::thread::spawn(move || {
            if matches!(
                deadline_wait.recv_timeout(std::time::Duration::from_secs(60)),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout)
            ) {
                timeout_cancel.store(true, Ordering::SeqCst);
            }
        });
        let request = RequestCtx::new(RequestSampling {
            temp: Some(0.0),
            ..Default::default()
        })
        .with_cancel(cancel.clone());
        let mut text = String::new();
        let stats = self
            .model
            .generate_vulkan_session(
                &mut self.session,
                prompt,
                max_tokens,
                Some(&request),
                |piece| {
                    text.push_str(piece);
                    if super::STOPS.iter().any(|s| text.contains(s)) {
                        request.abort();
                    }
                },
            )
            .map_err(|e| e.to_string())?;
        drop(deadline_done);
        let _ = deadline.join();
        if cancel.load(Ordering::SeqCst) { return Ok((String::new(),0)); }
        Ok((text, stats.n_gen))
    }
}
