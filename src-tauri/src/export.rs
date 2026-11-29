use base64::Engine;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[cfg(windows)]
async fn cdp(window: &WebviewWindow, method: &str, params: Value) -> Result<Value, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let method = method.to_owned();
    window
        .with_webview(move |view| unsafe {
            let callback = webview2_com::CallDevToolsProtocolMethodCompletedHandler::create(
                Box::new(move |status, result| {
                    let answer = status
                        .map_err(|e| e.to_string())
                        .map(|_| result.to_string())
                        .and_then(|s| serde_json::from_str(&s).map_err(|e| e.to_string()));
                    let _ = tx.send(answer);
                    Ok(())
                }),
            );
            let method = windows::core::HSTRING::from(method);
            let params = windows::core::HSTRING::from(params.to_string());
            if let Ok(core) = view.controller().CoreWebView2() {
                let _ = core.CallDevToolsProtocolMethod(&method, &params, &callback);
            }
        })
        .map_err(|e| e.to_string())?;
    tokio::time::timeout(std::time::Duration::from_secs(90), rx)
        .await
        .map_err(|_| "Export renderer timed out".to_string())?
        .map_err(|_| "Export renderer closed".to_string())?
}

#[cfg(windows)]
pub async fn dispatch(app: tauri::AppHandle, value: Value) -> Result<Value, String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let format = value["format"].as_str().ok_or("Missing export format")?;
    let html = value["html"].as_str().ok_or("Missing export HTML")?;
    if !["pdf", "png", "clipboard"].contains(&format) || html.len() > 100_000_000 {
        return Err("Invalid export payload".into());
    }
    let path = if format == "clipboard" {
        None
    } else {
        match rfd::AsyncFileDialog::new()
            .set_title("Export preview")
            .set_file_name(format!("Draft.{format}"))
            .add_filter(format.to_uppercase(), &[format])
            .save_file()
            .await
        {
            Some(file) => Some(file.path().to_path_buf()),
            None => return Ok(Value::Null),
        }
    };
    let script = format!(
        "window.exportBridge={{getPayload:async()=>{}}};",
        serde_json::to_string(html).map_err(|e| e.to_string())?
    );
    let (loaded_tx, mut loaded_rx) = tokio::sync::mpsc::unbounded_channel();
    let window = WebviewWindowBuilder::new(
        &app,
        format!("export-{}", NEXT.fetch_add(1, Ordering::Relaxed)),
        WebviewUrl::App("export.html".into()),
    )
    .on_page_load(move |_, event| {
        if event.event() == tauri::webview::PageLoadEvent::Finished {
            let _ = loaded_tx.send(());
        }
    })
    .title("Export")
    .inner_size(960.0, 1000.0)
    .visible(false)
    .initialization_script(&script)
    .build()
    .map_err(|e| e.to_string())?;
    let result =
        match tokio::time::timeout(std::time::Duration::from_secs(60), loaded_rx.recv()).await {
            Ok(Some(())) => render(&window, format).await,
            _ => Err("Export page failed to load".into()),
        };
    let _ = window.destroy();
    let bytes = result?;
    if let Some(path) = path {
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        return Ok(json!(path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()));
    }
    let image = image::load_from_memory(&bytes)
        .map_err(|e| e.to_string())?
        .into_rgba8();
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clipboard
        .set_image(arboard::ImageData {
            width: image.width() as usize,
            height: image.height() as usize,
            bytes: std::borrow::Cow::Owned(image.into_raw()),
        })
        .map_err(|e| e.to_string())?;
    let copied = clipboard.get_image().map_err(|e| e.to_string())?;
    if copied.width != 1920 {
        return Err("Clipboard image verification failed".into());
    }
    Ok(json!(true))
}

#[cfg(windows)]
async fn render(window: &WebviewWindow, format: &str) -> Result<Vec<u8>, String> {
    let ready = cdp(window, "Runtime.evaluate", json!({"expression":"new Promise((resolve,reject)=>{const end=Date.now()+60000;function poll(){if(window.exportReady)Promise.resolve(window.exportReady).then(resolve,reject);else if(Date.now()>end)reject(new Error('Export page did not load'));else setTimeout(poll,50)}poll()})", "awaitPromise":true,"returnByValue":true})).await?;
    if ready.get("exceptionDetails").is_some() {
        return Err(format!("Export layout failed: {ready}"));
    }
    let height = ready["result"]["value"]["height"]
        .as_u64()
        .ok_or("Export page returned no height")?;
    if format == "pdf" {
        return native_pdf(window).await;
    }
    let result = {
        if height > 6000 {
            return Err("Image is too tall. Export PDF or shorten the draft.".into());
        }
        cdp(
            window,
            "Emulation.setDeviceMetricsOverride",
            json!({"width":960,"height":height.max(1),"deviceScaleFactor":2,"mobile":false}),
        )
        .await?;
        cdp(window,"Page.captureScreenshot",json!({"format":"png","captureBeyondViewport":true,"fromSurface":true,"clip":{"x":0,"y":0,"width":960,"height":height.max(1),"scale":1}})).await?
    };
    base64::engine::general_purpose::STANDARD
        .decode(
            result["data"]
                .as_str()
                .ok_or("Renderer returned no export bytes")?,
        )
        .map_err(|e| e.to_string())
}

#[cfg(not(windows))]
pub async fn dispatch(_app: tauri::AppHandle, _value: Value) -> Result<Value, String> {
    Err("Native export currently requires Windows WebView2".into())
}

#[cfg(windows)]
async fn native_pdf(window: &WebviewWindow) -> Result<Vec<u8>, String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7,
    };
    use windows::core::Interface;
    let path =
        std::env::temp_dir().join(format!("instant-tex-export-{}.pdf", uuid::Uuid::new_v4()));
    let target = path.clone();
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |view| unsafe {
            let callback = webview2_com::PrintToPdfCompletedHandler::create(Box::new(
                move |status, success| {
                    let answer = status.map_err(|e| e.to_string()).and_then(|_| {
                        if success {
                            Ok(())
                        } else {
                            Err("PDF printing failed".into())
                        }
                    });
                    let _ = tx.send(answer);
                    Ok(())
                },
            ));
            let start = || -> windows::core::Result<()> {
                let settings = view
                    .environment()
                    .cast::<ICoreWebView2Environment6>()?
                    .CreatePrintSettings()?;
                settings.SetPageWidth(8.2677165354)?;
                settings.SetPageHeight(11.6929133858)?;
                settings.SetMarginTop(0.4)?;
                settings.SetMarginBottom(0.4)?;
                settings.SetMarginLeft(0.4)?;
                settings.SetMarginRight(0.4)?;
                settings.SetShouldPrintBackgrounds(true)?;
                view.controller()
                    .CoreWebView2()?
                    .cast::<ICoreWebView2_7>()?
                    .PrintToPdf(
                        &windows::core::HSTRING::from(target.to_string_lossy().as_ref()),
                        &settings,
                        &callback,
                    )
            };
            let _ = start();
        })
        .map_err(|e| e.to_string())?;
    let result = match tokio::time::timeout(std::time::Duration::from_secs(90), rx).await {
        Ok(Ok(Ok(()))) => std::fs::read(&path).map_err(|e| e.to_string()),
        Ok(Ok(Err(error))) => Err(error),
        _ => Err("Native PDF print failed or timed out".into()),
    };
    let _ = std::fs::remove_file(path);
    result
}
