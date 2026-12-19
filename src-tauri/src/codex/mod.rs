//! Explicit, tool-free Ask and Work through the official Codex app server.
mod installation;
mod session;
mod wire;
mod work;

use serde_json::Value;
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter, Manager};

static CODEX: OnceLock<session::Service> = OnceLock::new();

pub async fn dispatch(app: AppHandle, command: &str, value: Value) -> Result<Value, String> {
    let action = match command {
        "codex-status" => "status",
        "codex-login" => "login",
        "codex-open-login" => "open-login",
        "codex-cancel-login" => "cancel-login",
        "codex-logout" => "logout",
        "codex-models" => "models",
        "codex-ask" => "ask",
        "codex-work" => "work",
        "codex-cancel" => "cancel",
        _ => return Err("Unknown Codex command.".into()),
    };
    let service = CODEX.get_or_init(move || {
        let resources = app.path().resource_dir().ok();
        session::Service::start_with(
            Arc::new(move |event, value| {
                let _ = app.emit(event, value);
            }),
            move || wire::Wire::open(resources.as_deref()),
        )
    });
    service
        .request(action, value)?
        .await
        .map_err(|_| wire::DISCONNECTED.to_string())?
}

pub fn shutdown() {
    if let Some(service) = CODEX.get() {
        service.shutdown();
    }
}
