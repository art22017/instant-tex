//! Test adapter: exercise the release parser against a compiler job chosen
//! by the test runner. Never packaged or exposed as a desktop command.
use instant_tex_compile_staging_tests::pdf_sync::read_job;
use serde_json::Value;
use std::{env,fs,io::{self,BufRead,Write},path::PathBuf};
fn main() {
    let dir=PathBuf::from(env::args_os().nth(1).expect("fixture job"));
    let text=fs::read_to_string(dir.join("main.tex")).unwrap();
    let map=read_job(&dir,text.lines().count()).expect("real Tectonic SyncTeX map");
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let v:Value=serde_json::from_str(&line).unwrap();
        let reply=if let Some(line)=v["line"].as_u64() {map.forward(line as u32)}
            else{map.inverse(v["page"].as_u64().unwrap() as u32,v["x"].as_f64().unwrap() as f32,v["y"].as_f64().unwrap() as f32)
               .map(|line|serde_json::json!({"line":line}))};
        println!("{}",reply.unwrap_or(Value::Null));io::stdout().flush().unwrap();
    }
}
