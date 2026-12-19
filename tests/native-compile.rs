//! Standalone CLI exercising the same runner as the Tauri tex-build command.
//! Built by tests/compile-smoke.mjs, not shipped as an alternative compiler.
#[path = "../src-tauri/src/compile_core.rs"]
mod compile_core;
use std::{
    env,
    path::PathBuf,
    process::ExitCode,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let Some(dir) = args.first().map(PathBuf::from) else {
        return ExitCode::from(2);
    };
    let resources = env::var_os("INSTANT_TEX_TEST_RESOURCES").map(PathBuf::from);
    let Some(engine) =
        compile_core::find_engine(resources.as_deref(), None, env::var_os("PATH").as_deref())
    else {
        eprintln!("Missing Tectonic executable; set PATH or INSTANT_TEX_TEST_RESOURCES");
        return ExitCode::from(2);
    };
    let cancel = Arc::new(AtomicBool::new(false));
    if args.iter().any(|a| a == "--cancel") {
        let c = cancel.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(4));
            c.store(true, Ordering::Release);
        });
    }
    let limit = if args.iter().any(|a| a == "--timeout") {
        Duration::ZERO
    } else {
        Duration::from_secs(360)
    };
    match compile_core::run(
        &engine,
        &dir,
        args.iter().any(|a| a == "--warm"),
        &cancel,
        limit,
    ) {
        Ok(output) => {
            println!(
                "source={} bytes={} elapsed_ms={}",
                engine.source,
                output.bytes.len(),
                output.elapsed_ms
            );
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
