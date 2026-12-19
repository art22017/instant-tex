//! Targeted native tests without the unrelated Tauri/GPU build graph. These are
//! the actual application source modules, not substitutes for its staging or locks.
#![allow(dead_code)]
#[path = "../../../src-tauri/src/compiler_catalog.rs"]
mod compiler_catalog;
#[path = "../../../src-tauri/src/compile_core.rs"]
mod compile_core;
#[path = "../../../src-tauri/src/pdf_sync.rs"]
pub mod pdf_sync;
#[path = "../../../src-tauri/src/compile_session.rs"]
mod compile_session;
#[path = "../../../src-tauri/src/document.rs"]
mod document;
#[path = "../../../src-tauri/src/preferences.rs"]
mod preferences;
#[path = "../../../src-tauri/src/workspace_load.rs"]
mod workspace_load;
#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::json;
    use std::{env, fs, path::PathBuf, process::Command, sync::atomic::Ordering, time::Duration};
    use uuid::Uuid;
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let p = env::temp_dir().join(format!("instant-tex-staging-test-{}", Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn jobs_do_not_overlap_or_publish_cancelled_results() {
        let session = compile_session::Session::new();
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let job = session.begin(a).unwrap();
        assert!(session.begin(b).is_err());
        assert!(!session.cancel(b).unwrap());
        assert!(!job.cancelled.load(Ordering::Acquire));
        assert!(session.cancel(a).unwrap());
        assert!(job.cancelled.load(Ordering::Acquire));
        assert!(job.stage(vec![1], None).is_err());
        assert!(session.artifact(a).is_err());
        let next = session.begin(b).unwrap();
        let token = next.stage(vec![2], None).unwrap();
        session.accept(b, token).unwrap();
        assert!(!session.cancel(b).unwrap());
        assert_eq!(session.artifact(b).unwrap().as_slice(), &[2]);
        assert!(session.artifact(a).is_err());
        let last = session.begin(a).unwrap();
        let token = last.stage(vec![3], None).unwrap();
        session.accept(a, token).unwrap();
        assert_eq!(session.artifact(a).unwrap().as_slice(), &[3]);
        assert_eq!(session.artifact(b).unwrap().as_slice(), &[2]);
    }
    #[test]
    fn snapshot_writes_real_binary_and_bib_without_altering_names() {
        let dir = Temp::new();
        let png = include_bytes!("../../../examples/plot.png");
        let bib="@book{studyfixture,author={Sample Author},title={Study Fixture Reference},publisher={Example Press},year={2026}}";
        let tex="\\documentclass{article}\\usepackage{graphicx}\\begin{document}\nAttached figure and source: \\cite{studyfixture}.\n\\includegraphics[width=20mm]{рисунки/График 1.png}\n\\bibliographystyle{plain}\\bibliography{references}\n\\end{document}";
        compile_session::prepare(&dir.0,json!({"text":tex,"assets":{"рисунки/График 1.png":{"mime":"image/png","data":STANDARD.encode(png)},"references.bib":{"mime":"application/x-bibtex","data":bib}}})).unwrap();
        assert_eq!(fs::read(dir.0.join("рисунки/График 1.png")).unwrap(), png);
        assert_eq!(
            fs::read_to_string(dir.0.join("references.bib")).unwrap(),
            bib
        );
        assert_eq!(fs::read_to_string(dir.0.join("main.tex")).unwrap(), tex);
        // Running the actual process is an explicit opt-in for reproducible offline CI.
        let Ok(mode) = env::var("INSTANT_TEX_STAGING_LIVE") else {
            return;
        };
        assert!(matches!(mode.as_str(), "warm" | "offline"));
        let engine = compile_core::find_engine(None, None, env::var_os("PATH").as_deref())
            .expect("Tectonic missing");
        let s = compile_session::Session::new();
        let id = Uuid::new_v4();
        let permit = s.begin(id).unwrap();
        let cancelled = permit.cancelled.clone();
        let artifact = std::thread::scope(|scope| {
            let process = scope.spawn(|| {
                compile_core::run(
                    &engine,
                    &dir.0,
                    mode == "warm",
                    &cancelled,
                    Duration::from_secs(360),
                )
            });
            assert!(s.begin(Uuid::new_v4()).is_err());
            process.join().unwrap().unwrap()
        });
        assert!(artifact.bytes.starts_with(b"%PDF-"));
        let token = permit.stage(artifact.bytes, None).unwrap();
        s.accept(id, token).unwrap();
        let result = s.artifact(id).unwrap();
        let pdf = dir.0.join("main.pdf");
        assert_eq!(&*result, &fs::read(&pdf).unwrap());
        let out = Command::new("pdftotext")
            .arg(&pdf)
            .arg("-")
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(
            out.status.success() && text.contains("Study Fixture Reference"),
            "{text}"
        );
        let out = Command::new("pdfimages")
            .arg("-list")
            .arg(&pdf)
            .output()
            .unwrap();
        let list = String::from_utf8_lossy(&out.stdout);
        assert!(
            out.status.success()
                && list
                    .lines()
                    .skip(2)
                    .any(|l| l.split_whitespace().nth(2) == Some("image")),
            "{list}"
        );
        println!("PASS actual image XObject, resolved BibTeX record, immutable staged Unicode filename, blocked overlapping native job; {} PDF bytes",result.len());
    }

    /// Opt in with an absolute bin directory belonging to an initialized, local TeX
    /// Live/MiKTeX installation. No network/package installer is used for this test.
    #[test]
    #[ignore]
    fn selected_system_engine_produces_a_readable_accepted_pdf() {
        let dir = Temp::new();
        let kind=env::var("INSTANT_TEX_TEST_ENGINE").expect("INSTANT_TEX_TEST_ENGINE");
        let p=compiler_catalog::kind(Some(&kind)).unwrap();
        let bin=env::var_os("INSTANT_TEX_TEST_BIN").expect("INSTANT_TEX_TEST_BIN");
        let lookup=compiler_catalog::Search::system(None,None,Some(bin));
        let choice=compiler_catalog::Choice{program:p,path:None};
        if p==compile_core::Program::Lua {
            let info=lookup.info(&choice);
            assert_eq!(info["discovered"],true);
            assert_eq!(info["available"],false);
            assert!(lookup.resolve(&choice).is_err());
            return;
        }
        let found=lookup.resolve(&choice).unwrap();
        assert_eq!(found.engine.source,"path");
        let tex=r"\documentclass{article}
\usepackage{graphicx}
\begin{document}
\section{Measured decay}\label{sec:measured}
The reference in section~\ref{sec:measured} resolves after a second pass.
A plotted point satisfies $y=x^2$.
\includegraphics[width=10mm]{heatmap.png}
\end{document}";
        compile_session::prepare(&dir.0,json!({"text":tex,"assets":{"heatmap.png":{"mime":"image/png","data":STANDARD.encode(include_bytes!("../../../examples/plot.png"))}}})).unwrap();
        let session=compile_session::Session::new();
        let id=Uuid::new_v4();
        let job=session.begin(id).unwrap();
        let artifact=compile_core::run_selected(&found.engine,p,found.driver,&dir.0,false,&job.cancelled,Duration::from_secs(60))
            .unwrap_or_else(|e|panic!("{}: {e}",p.label()));
        let map=pdf_sync::read_job(&dir.0,tex.lines().count());
        let synced=map.is_some();
        assert!(synced,"The staged source must match the generated PDF on supported engines.");
        let token=job.stage_synced(artifact.bytes,None,map).unwrap();
        session.accept(id,token).unwrap();
        let pdf=dir.0.join("main.pdf");
        assert_eq!(session.artifact(id).unwrap().as_slice(),fs::read(&pdf).unwrap());
        let out=Command::new("pdftotext").arg(&pdf).arg("-").output().unwrap();
        let text=String::from_utf8_lossy(&out.stdout);
        assert!(out.status.success() && text.contains("section 1 resolves"),"{text}");
        let images=Command::new("pdfimages").arg("-list").arg(&pdf).output().unwrap();
        assert!(String::from_utf8_lossy(&images.stdout).lines().skip(2).any(|l| l.split_whitespace().nth(2)==Some("image")));
        println!("{} {:?}, offline PDF {} B in {} ms, reference and image verified; source maps: {}",p.label(),found.driver,fs::metadata(&pdf).unwrap().len(),artifact.elapsed_ms,synced);
        if let Some(out)=env::var_os("INSTANT_TEX_TEST_EVIDENCE"){
            let name=PathBuf::from(out).join(format!("{}-staged.pdf",p.id()));
            fs::copy(&pdf,name).unwrap();
            fs::copy(dir.0.join("main.synctex.gz"),PathBuf::from(env::var_os("INSTANT_TEX_TEST_EVIDENCE").unwrap()).join(format!("{}-synctex.gz",p.id()))).unwrap();
        }
    }
}
