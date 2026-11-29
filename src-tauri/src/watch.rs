use super::*;
use notify::{RecursiveMode, Watcher};
pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let (tx, rx) = std::sync::mpsc::channel();
        let mut watcher = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            let _ = tx.send(e);
        })
        .unwrap();
        let mut watching = None;
        loop {
            let next = app
                .state::<State>()
                .file
                .lock()
                .unwrap()
                .as_ref()
                .map(|(p, _, _)| p.parent().unwrap().to_owned());
            if next != watching {
                if let Some(p) = watching.take() {
                    let _ = watcher.unwatch(&p);
                }
                if let Some(p) = next {
                    let _ = watcher.watch(&p, RecursiveMode::NonRecursive);
                    watching = Some(p);
                }
            }
            if rx
                .recv_timeout(std::time::Duration::from_millis(200))
                .is_err()
            {
                continue;
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
            while rx.try_recv().is_ok() {}
            let state = app.state::<State>();
            let mut file = state.file.lock().unwrap();
            if let Some((p, id, r)) = file.as_mut() {
                let mut result = open(p);
                for _ in 0..4 {
                    if result
                        .as_ref()
                        .is_ok_and(|v| v["text"].as_str().is_some_and(|s| !s.is_empty()))
                    {
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(40));
                    result = open(p);
                }
                match result {
                    Ok(mut d) => {
                        let next = revision(&d);
                        if next != *r {
                            *r = next.clone();
                            d["type"] = json!("changed");
                            d["id"] = json!(id);
                            d["revision"] = json!(next);
                            let _ = app.emit("file-event", d);
                        } else {
                            let _ = app.emit("file-event", json!({"type":"recovered","id":id}));
                        }
                    }
                    Err(e) => {
                        let _ = app.emit("file-event", json!({"type":"error","id":id,"message":e}));
                    }
                }
            }
        }
    });
}
