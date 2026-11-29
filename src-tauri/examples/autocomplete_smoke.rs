#[path = "../src/autocomplete.rs"]
mod autocomplete;
fn main() -> Result<(), String> {
    let root = std::path::PathBuf::from(std::env::var("APPDATA").map_err(|e| e.to_string())?)
        .join("InstantTeX/autocomplete");
    let engine = autocomplete::Autocomplete::new(root.clone());
    let settings = root.join("settings.json");
    let previous = std::fs::read(&settings).ok();
    engine.configure(autocomplete::Config {
        device: std::env::var("AUTOCOMPLETE_DEVICE").unwrap_or_else(|_| "cpu".into()),
        max_tokens: 8,
        inline_middle: false,
    })?;
    match previous {
        Some(bytes) => std::fs::write(&settings, bytes).unwrap(),
        None => {
            let _ = std::fs::remove_file(&settings);
        }
    };
    println!("Loading existing GGUF");
    println!("{}", serde_json::to_string(&engine.start()?).unwrap());
    for run in 1..=3 {
        let result = engine.complete(autocomplete::Input {
            prefix: "\\documentclass{article}\n\\begin{document}\nThe sum of two numbers is".into(),
            suffix: "\n\\end{document}".into(),
        })?;
        println!("{}", serde_json::to_string(&result).unwrap());
        println!("run={run}");
    }
    engine.stop()?;
    Ok(())
}
