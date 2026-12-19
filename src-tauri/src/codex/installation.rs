//! Only launch a native installation. Check the App Server's own version
//! on initialize, before requesting a device code or sending document data.
use semver::Version;
use std::{
    env, fs,
    path::{Path, PathBuf},
};

const MINIMUM: Version = Version::new(0, 177, 3);

pub(super) fn check_version(agent: Option<&str>) -> Result<(), String> {
    // The first product token is "<clientInfo.name>/<server version>".
    // The final parenthesized version is Instant TeX's own version.
    let actual = agent
        .and_then(|s| s.split_ascii_whitespace().next())
        .and_then(|product| product.split_once('/'))
        .and_then(|(_, version)| Version::parse(version).ok());
    match actual {
        Some(version) if version >= MINIMUM => Ok(()),
        Some(version) => Err(format!(
            "Codex CLI {version} is too old. Update to {MINIMUM} or later."
        )),
        None => Err(format!(
            "Could not verify the Codex CLI version. Use {MINIMUM} or later."
        )),
    }
}

pub(super) fn locate(resources: Option<&Path>) -> Result<PathBuf, String> {
    if !cfg!(all(
        target_arch = "x86_64",
        any(windows, target_os = "linux")
    )) {
        return Err("This build supports Codex on x64 Windows and Linux only.".into());
    }
    let mut dirs = Vec::new();
    #[cfg(windows)]
    for base in ["LOCALAPPDATA", "ProgramFiles"]
        .into_iter()
        .filter_map(env::var_os)
        .map(PathBuf::from)
    {
        dirs.push(base.join(r"Programs\OpenAI\Codex\bin"));
        dirs.push(base.join(r"OpenAI\Codex\bin"));
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(home) = env::var_os("HOME") {
            dirs.push(PathBuf::from(home).join(".local/bin"));
        }
        dirs.extend(["/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    }
    // Preserve portable installations. Never search the current document folder.
    if let Some(root) = resources {
        dirs.push(root.join("tools"));
    }
    if let Some(root) = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_owned))
    {
        dirs.push(root.join("tools"));
    }
    #[cfg(windows)]
    if let Some(path) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&path).take(256));
    }
    let mut rejected = false;
    let mut seen = std::collections::HashSet::new();
    for dir in dirs {
        if !dir.is_absolute() || !seen.insert(dir.clone()) {
            continue;
        }
        #[cfg(windows)]
        if !matches!(dir.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)))
        {
            continue;
        }
        let candidate = dir.join(if cfg!(windows) { "codex.exe" } else { "codex" });
        let Ok(path) = fs::canonicalize(candidate) else {
            continue;
        };
        if path.is_file() && trusted(&path) {
            return Ok(path);
        }
        rejected = true;
    }
    if rejected {
        Err("Could not verify the local Codex executable. Install the official native x64 Codex CLI.".into())
    } else {
        Err(format!("Codex CLI not found. Install the official x64 CLI {MINIMUM} or later, then sign in again."))
    }
}

#[cfg(windows)]
fn trusted(path: &Path) -> bool {
    use std::{mem::size_of, os::windows::ffi::OsStrExt, ptr};
    use windows_sys::Win32::Security::{
        Cryptography::{szOID_ORGANIZATION_NAME, CertGetNameStringW, CERT_NAME_ATTR_TYPE},
        WinTrust::*,
    };

    let wide: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut file = WINTRUST_FILE_INFO {
        cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: wide.as_ptr(),
        ..Default::default()
    };
    let mut data = WINTRUST_DATA {
        cbStruct: size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 { pFile: &mut file },
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // SAFETY: file and wide outlive both calls. The provider owns the leaf
    // certificate until CLOSE. Only inspect the chain that Windows validated.
    unsafe {
        let status = WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            (&mut data as *mut WINTRUST_DATA).cast(),
        );
        let approved = (|| {
            if status != 0 || data.hWVTStateData.is_null() {
                return None;
            }
            let provider = WTHelperProvDataFromStateData(data.hWVTStateData);
            if provider.is_null() {
                return None;
            }
            let signer = WTHelperGetProvSignerFromChain(provider, 0, 0, 0);
            if signer.is_null() {
                return None;
            }
            let cert = WTHelperGetProvCertFromChain(signer, 0).as_ref()?.pCert;
            if cert.is_null() {
                return None;
            }
            let mut name = [0u16; 128];
            let len = CertGetNameStringW(
                cert,
                CERT_NAME_ATTR_TYPE,
                0,
                szOID_ORGANIZATION_NAME.cast(),
                name.as_mut_ptr(),
                name.len() as u32,
            ) as usize;
            let publisher = String::from_utf16(name.get(..len.checked_sub(1)?)?).ok()?;
            Some(matches!(
                publisher.as_str(),
                "OpenAI OpCo, LLC" | "OpenAI, LLC"
            ))
        })();
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            (&mut data as *mut WINTRUST_DATA).cast(),
        );
        approved == Some(true)
    }
}

#[cfg(target_os = "linux")]
fn trusted(path: &Path) -> bool {
    use std::{io::Read, os::unix::fs::MetadataExt};
    // Linux distributions can repack the native CLI. Restrict its location,
    // owner, permissions and format instead of running shell or npm shims.
    let uid = rustix::process::geteuid().as_raw();
    for item in path.ancestors() {
        let Ok(meta) = fs::metadata(item) else {
            return false;
        };
        if (meta.uid() != 0 && meta.uid() != uid) || meta.mode() & 0o022 != 0 {
            return false;
        }
        if item == path && meta.mode() & 0o111 == 0 {
            return false;
        }
    }
    let mut header = [0; 20];
    fs::File::open(path)
        .and_then(|mut file| file.read_exact(&mut header))
        .is_ok()
        && &header[..6] == b"\x7fELF\x02\x01"
        && header[18..] == [62, 0]
}

#[cfg(not(any(windows, target_os = "linux")))]
fn trusted(_: &Path) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_floor_uses_the_server_product_and_semantic_order() {
        for version in [
            "0.177.3",
            "0.177.10",
            "0.178.0",
            "0.200.0",
            "1.0.0",
            "1.0.1+build",
        ] {
            let agent = format!("instant-tex/{version} (Windows; x86_64) (instant-tex; 1.1.1)");
            assert!(check_version(Some(&agent)).is_ok(), "{version}");
        }
        for agent in [
            "instant-tex/0.177.2 (instant-tex; 9.0.0)",
            "x/0.9.9",
            "x/0.177.3-alpha.1",
            "x/3.x",
            "x",
            "",
        ] {
            assert!(check_version(Some(agent)).is_err(), "{agent}");
        }
        assert!(check_version(None).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn an_unsigned_test_binary_is_not_an_openai_installation() {
        assert!(!trusted(&env::current_exe().unwrap()));
    }
}
