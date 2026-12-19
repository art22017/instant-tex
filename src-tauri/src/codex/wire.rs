//! The official Codex CLI owns authentication. No token files are read by Instant TeX.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver, SyncSender, TryRecvError},
    thread,
};

pub(super) const DISCONNECTED: &str = "Lost the local Codex connection. Sign in again.";
const NOT_INSTALLED: &str =
    "Codex CLI not found. Install the official Codex CLI 0.178.0, then sign in again.";
const UNSUPPORTED: &str =
    "Codex did not confirm the isolated profile. Use the official Codex CLI 0.178.0.";
const UNSUPPORTED_PLATFORM: &str =
    "This build supports Codex on x64 Windows and Linux only.";
const INVALID_INSTALLED: &str =
    "Install the official x64 Codex CLI 0.178.0 to use ChatGPT.";
const INVALID_BUNDLED: &str =
    "The bundled Codex executable failed its integrity check. Reinstall Instant TeX from a trusted source.";
const MAX_FRAME: usize = 4 * 1024 * 1024;

pub(super) const SETTINGS: &[&str] = &[
    r#"cli_auth_credentials_store="ephemeral""#,
    r#"forced_login_method="chatgpt""#,
    r#"model_provider="openai""#,
    r#"web_search="disabled""#,
    r#"history.persistence="none""#,
    "analytics.enabled=false",
    "feedback.enabled=false",
    "project_doc_max_bytes=0",
    "include_environment_context=false",
    "mcp_servers={}",
    "features.shell_tool=false",
    "features.shell_snapshot=false",
    "features.unified_exec=false",
    "features.apps=false",
    "features.plugins=false",
    "features.skill_mcp_dependency_install=false",
    "features.hooks=false",
    "features.memories=false",
    "features.goals=false",
    "features.view_image=false",
    "features.image_generation=false",
    "features.browser_use=false",
    "features.computer_use=false",
    "features.multi_agent=false",
    "features.multi_agent_v2=false",
];

#[cfg(windows)]
fn system() -> Result<PathBuf, String> {
    std::env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("System32"))
        .ok_or_else(|| NOT_INSTALLED.into())
}

#[cfg(windows)]
fn installed_executable() -> Result<PathBuf, String> {
    let bin = ["LOCALAPPDATA", "ProgramFiles"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .flat_map(|base| {
            [
                base.join(r"Programs\OpenAI\Codex\bin\codex.exe"),
                base.join(r"OpenAI\Codex\bin\codex.exe"),
            ]
        })
        .find(|path| path.is_absolute() && path.is_file())
        .ok_or(NOT_INSTALLED)?;
    fs::canonicalize(bin).map_err(|_| NOT_INSTALLED.into())
}

#[cfg(unix)]
fn installed_executable() -> Result<PathBuf, String> {
    use std::os::unix::fs::PermissionsExt;
    // These locations are absolute and independent of PATH/current document.
    let user = std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/bin/codex"));
    user.into_iter()
        .chain(["/usr/local/bin/codex", "/usr/bin/codex"].map(PathBuf::from))
        .filter(|path| path.is_absolute())
        .filter_map(|path| fs::canonicalize(path).ok())
        .find(|path| {
            fs::metadata(path).ok().is_some_and(|m| {
                let mode = m.permissions().mode();
                m.is_file() && mode & 0o111 != 0 && mode & 0o022 == 0
            })
        })
        .ok_or_else(|| NOT_INSTALLED.into())
}

#[cfg(not(any(unix, windows)))]
fn installed_executable() -> Result<PathBuf, String> {
    Err(NOT_INSTALLED.into())
}

fn bundled_executable(resources: Option<&Path>) -> Result<Option<PathBuf>, String> {
    let name = if cfg!(windows) { "codex.exe" } else { "codex" };
    let sibling = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));
    for base in resources.map(Path::to_path_buf).into_iter().chain(sibling) {
        let path = base.join("tools").join(name);
        if path.try_exists().map_err(|_| NOT_INSTALLED)? {
            let path = fs::canonicalize(path).map_err(|_| NOT_INSTALLED)?;
            return Ok(Some(path));
        }
    }
    Ok(None)
}

fn bundle_digest() -> Option<&'static str> {
    if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        // Official codex 0.178.0 Windows x64 release payload.
        Some("6eec5fe53d543a96e588e4c21810824b31154770dea9dac1ad2c1d9c8a177c42")
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        // Official codex 0.178.0 Linux x64 release payload.
        Some("fd1a66f8a2b9da897fab5da8918ed8fa34c821e16ab15c1ecf3dc82dce89d3f4")
    } else {
        None
    }
}

fn verified_executable(
    bundled: Option<PathBuf>,
    find_installed: impl FnOnce() -> Result<PathBuf, String>,
    expected: &str,
) -> Result<PathBuf, String> {
    let (exe, error) = match bundled {
        Some(path) => (path, INVALID_BUNDLED),
        None => (find_installed()?, INVALID_INSTALLED),
    };
    verify_digest(&exe, expected).map_err(|()| error)?;
    Ok(exe)
}

fn verify_digest(path: &Path, expected: &str) -> Result<(), ()> {
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(());
    }
    let mut file = fs::File::open(path).map_err(|_| ())?;
    let metadata = file.metadata().map_err(|_| ())?;
    if !metadata.is_file() || metadata.len() > 650 * 1024 * 1024 {
        return Err(());
    }
    let mut digest = Sha256::new();
    let mut buffer = [0; 65_536];
    loop {
        let n = file.read(&mut buffer).map_err(|_| ())?;
        if n == 0 {
            break;
        }
        digest.update(&buffer[..n]);
    }
    if !format!("{:x}", digest.finalize()).eq_ignore_ascii_case(expected) {
        return Err(());
    }
    Ok(())
}

pub(super) const DEVICE_URL: &str = "https://auth.openai.com/codex/device";

pub(super) fn open_device_page() -> Result<(), String> {
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new(system()?.join("rundll32.exe"));
        c.creation_flags(0x08000000)
            .arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(target_os = "macos")]
    let mut command = Command::new("/usr/bin/open");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = Command::new("/usr/bin/xdg-open");
    #[cfg(not(any(unix, windows)))]
    let mut command = Command::new("");
    let mut child = command
        .arg(DEVICE_URL)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| {
            "Could not open the browser. Open the displayed OpenAI sign-in page manually.".to_string()
        })?;
    // Reap the launcher without blocking the native event loop or reading output.
    thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

struct Profile(PathBuf);

impl Profile {
    fn new() -> Result<Self, String> {
        let root = std::env::temp_dir().join(format!("instant-tex-codex-{}", uuid::Uuid::new_v4()));
        let mut directory = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            directory.mode(0o700);
        }
        directory
            .create(&root)
            .map_err(|_| "Could not create an isolated Codex profile.")?;
        let profile = Self(root);
        fs::create_dir(profile.home())
            .and_then(|_| fs::create_dir(profile.workdir()))
            .map_err(|_| "Could not create an isolated Codex profile.")?;
        Ok(profile)
    }
    fn home(&self) -> PathBuf {
        self.0.join("codex-home")
    }
    fn workdir(&self) -> PathBuf {
        self.0.join("workspace")
    }
}

impl Drop for Profile {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub(super) struct Wire {
    child: Child,
    profile: Profile,
    outgoing: SyncSender<Value>,
    incoming: Receiver<Value>,
}

impl Wire {
    pub(super) fn open(resources: Option<&Path>) -> Result<Self, String> {
        let pinned = bundle_digest().ok_or(UNSUPPORTED_PLATFORM)?;
        let executable =
            verified_executable(bundled_executable(resources)?, installed_executable, pinned)?;
        Self::spawn(&executable)
    }

    pub(super) fn spawn(exe: &Path) -> Result<Self, String> {
        Self::spawn_command(Command::new(exe))
    }

    #[cfg(all(test, unix))]
    pub(super) fn spawn_fixture(script: &Path) -> Result<Self, String> {
        // Interpret the generated script as data rather than exec'ing its new
        // inode, which is subject to Linux's ETXTBSY while another fork still
        // holds an inherited writer before its own exec.
        let mut python = Command::new("/usr/bin/python3");
        python.arg(script);
        Self::spawn_command(python)
    }

    fn spawn_command(mut command: Command) -> Result<Self, String> {
        let profile = Profile::new()?;
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        command.env_clear();
        for name in [
            "SystemRoot",
            "WINDIR",
            "SystemDrive",
            "TEMP",
            "TMP",
            "TMPDIR",
            "LANG",
            "LC_ALL",
        ] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        command
            .current_dir(profile.workdir())
            .env("HOME", &profile.0)
            .env("USERPROFILE", &profile.0)
            .env("CODEX_HOME", profile.home())
            .args(["app-server", "--listen", "stdio://", "--strict-config"]);
        for value in SETTINGS {
            command.arg("-c").arg(OsStr::new(value));
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| NOT_INSTALLED)?;
        let (Some(mut input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(DISCONNECTED.into());
        };
        let (outgoing, writes) = mpsc::sync_channel::<Value>(12);
        thread::spawn(move || {
            while let Ok(value) = writes.recv() {
                if serde_json::to_writer(&mut input, &value).is_err()
                    || input.write_all(b"\n").and_then(|_| input.flush()).is_err()
                {
                    break;
                }
            }
        });
        let (reads, incoming) = mpsc::sync_channel(32);
        thread::spawn(move || {
            let mut reader = BufReader::new(output);
            while let Ok(Some(frame)) = read_frame(&mut reader) {
                if reads.send(frame).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            profile,
            outgoing,
            incoming,
        })
    }

    pub(super) fn send(&self, value: Value) -> Result<(), String> {
        self.outgoing
            .try_send(value)
            .map_err(|_| DISCONNECTED.into())
    }
    pub(super) fn next(&self) -> Result<Option<Value>, String> {
        match self.incoming.try_recv() {
            Ok(value) => Ok(Some(value)),
            Err(TryRecvError::Empty) => Ok(None),
            Err(TryRecvError::Disconnected) => Err(DISCONNECTED.into()),
        }
    }
    pub(super) fn verify_home(&self, home: &Value) -> Result<(), String> {
        let got = home.as_str().and_then(|path| fs::canonicalize(path).ok());
        if got.is_none() || got != fs::canonicalize(self.profile.home()).ok() {
            return Err(UNSUPPORTED.into());
        }
        self.verify_volatile()
    }
    pub(super) fn verify_volatile(&self) -> Result<(), String> {
        // Never open or deserialize auth.json, even if an incompatible CLI writes it.
        if !matches!(
            self.profile.home().join("auth.json").try_exists(),
            Ok(false)
        ) {
            return Err(UNSUPPORTED.into());
        }
        Ok(())
    }
}

impl Drop for Wire {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn read_frame(reader: &mut impl BufRead) -> Result<Option<Value>, ()> {
    let mut line = Vec::new();
    loop {
        let buf = reader.fill_buf().map_err(|_| ())?;
        if buf.is_empty() {
            return if line.is_empty() { Ok(None) } else { Err(()) };
        }
        let newline = buf.iter().position(|byte| *byte == b'\n');
        let used = newline.map_or(buf.len(), |n| n + 1);
        if line.len() + used > MAX_FRAME {
            return Err(());
        }
        line.extend_from_slice(&buf[..used]);
        reader.consume(used);
        if newline.is_some() {
            return serde_json::from_slice::<Value>(&line)
                .ok()
                .filter(Value::is_object)
                .map(Some)
                .ok_or(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bundled_and_installed_candidates_require_the_same_pinned_digest() {
        let profile = Profile::new().unwrap();
        let bundle = profile.workdir().join("bundled");
        let installed = profile.workdir().join("installed");
        fs::write(&bundle, b"hello").unwrap();
        fs::write(&installed, b"hello").unwrap();
        let pin = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
        assert!(verify_digest(&bundle, "").is_err());
        assert_eq!(
            verified_executable(Some(bundle.clone()), || panic!("prefer bundle"), pin).unwrap(),
            bundle
        );
        assert_eq!(
            verified_executable(None, || Ok(installed.clone()), pin).unwrap(),
            installed
        );
        fs::write(&bundle, b"changed").unwrap();
        assert_eq!(
            verified_executable(
                Some(bundle),
                || panic!("a corrupt bundle cannot fall back"),
                pin
            )
            .unwrap_err(),
            INVALID_BUNDLED
        );
        fs::write(&installed, b"wrong version").unwrap();
        assert_eq!(
            verified_executable(None, || Ok(installed), pin).unwrap_err(),
            INVALID_INSTALLED
        );
    }

    #[test]
    fn bounded_jsonl_reader_rejects_oversized_invalid_and_incomplete_frames() {
        let long = [vec![b' '; MAX_FRAME], b"{}\n".to_vec()].concat();
        assert!(read_frame(&mut long.as_slice()).is_err());
        assert!(read_frame(&mut b"{broken}\n".as_slice()).is_err());
        assert!(read_frame(&mut b"{}".as_slice()).is_err());
        let mut frames = b"{\"id\":7}\r\n{\"id\":8}\n".as_slice();
        assert_eq!(read_frame(&mut frames).unwrap().unwrap()["id"], 7);
        assert_eq!(read_frame(&mut frames).unwrap().unwrap()["id"], 8);
        assert!(read_frame(&mut frames).unwrap().is_none());
    }
}
