//! Stage beside the target. Do not truncate, unlink or temporarily move the
//! original. A failed write/sync/conflict/replace leaves the original intact.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};
fn fail(m: impl Into<String>) -> io::Error {
    io::Error::other(m.into())
}
struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn directory(p: &Path) -> &Path {
    p.parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
}
fn stage(p: &Path, bytes: &[u8]) -> io::Result<(Temp, File)> {
    let path = directory(p).join(format!(".instant-tex-save-{}.tmp", uuid::Uuid::new_v4()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&path)?;
    let temp = Temp(path); // only remove a name which we successfully created
    if let Err(e) = file.write_all(bytes).and_then(|()| file.flush()) {
        drop(file);
        return Err(e);
    }
    Ok((temp, file))
}
#[derive(PartialEq, Eq)]
struct Stamp {
    size: u64,
    modified: Option<SystemTime>,
    digest: [u8; 32],
    #[cfg(unix)]
    unix: (u64, u64, u32, u32, u32, i64, i64),
}
fn observe(p: &Path) -> io::Result<Option<(Stamp, File)>> {
    let named = match fs::symlink_metadata(p) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    if !named.is_file() || named.file_type().is_symlink() {
        return Err(fail(
            "Choose a regular file, not a folder or symbolic link",
        ));
    }
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(rustix::fs::OFlags::NOFOLLOW.bits() as i32);
    }
    let mut file = opts.open(p)?;
    let m = file.metadata()?;
    if m.len() > 100 * 1024 * 1024 {
        return Err(fail("The destination file is too large to replace safely"));
    }
    let mut sha = Sha256::new();
    let mut buf = [0u8; 32 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        sha.update(&buf[..n]);
    }
    #[cfg(unix)]
    let unix = {
        use std::os::unix::fs::MetadataExt;
        (
            m.dev(),
            m.ino(),
            m.mode(),
            m.uid(),
            m.gid(),
            m.ctime(),
            m.ctime_nsec(),
        )
    };
    Ok(Some((
        Stamp {
            size: m.len(),
            modified: m.modified().ok(),
            digest: sha.finalize().into(),
            #[cfg(unix)]
            unix,
        },
        file,
    )))
}
#[cfg(unix)]
fn preserve(old: &File, new: &File) -> io::Result<()> {
    use rustix::fs::{fchown, Gid, Uid};
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let a = old.metadata()?;
    let b = new.metadata()?;
    // Failing is safer than silently removing other hard-link aliases, changing
    // ownership or retaining privilege-bearing executable bits on new bytes.
    if a.nlink() != 1 || a.mode() & 0o6000 != 0 {
        return Err(fail(
            "The file has special permissions or multiple hard links. Save it as a new file.",
        ));
    }
    if a.uid() != b.uid() || a.gid() != b.gid() {
        fchown(
            new,
            Some(Uid::from_raw(a.uid())),
            Some(Gid::from_raw(a.gid())),
        )?;
    }
    new.set_permissions(fs::Permissions::from_mode(a.mode() & 0o777))?;
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    preserve_xattrs(old, new)?;
    Ok(())
}
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn preserve_xattrs(old: &File, new: &File) -> io::Result<()> {
    use rustix::fs::{
        fgetxattr, fgetxattr_query, flistxattr, flistxattr_query, fremovexattr, fsetxattr,
        XattrFlags,
    };
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt;
    fn names(fd: &File) -> io::Result<Vec<Vec<u8>>> {
        let n = match flistxattr_query(fd) {
            Ok(n) => n,
            Err(e) if e == rustix::io::Errno::NOTSUP => return Ok(vec![]),
            Err(e) => return Err(e.into()),
        };
        if n > 1024 * 1024 {
            return Err(fail("The file has too many extended attributes"));
        }
        let mut names = vec![0; n];
        let used = flistxattr(fd, &mut names[..])?;
        Ok(names[..used]
            .split(|b| *b == 0)
            .filter(|k| !k.is_empty())
            .map(|k| k.to_vec())
            .collect())
    }
    fn read(fd: &File, name: &OsStr) -> io::Result<Vec<u8>> {
        let n = fgetxattr_query(fd, name)?;
        if n > 1024 * 1024 {
            return Err(fail(
                "Could not safely preserve the extended file attributes",
            ));
        }
        let mut v = vec![0; n];
        let used = fgetxattr(fd, name, &mut v[..])?;
        v.truncate(used);
        Ok(v)
    }
    let previous = names(old)?;
    for key in names(new)?.into_iter().filter(|k| !previous.contains(k)) {
        // New files can inherit a directory ACL the original did not have.
        // Never broaden access through replacement with a newly inherited ACL.
        if key == b"system.posix_acl_access" || key.starts_with(b"user.") {
            fremovexattr(new, OsStr::from_bytes(&key))?;
        } else {
            return Err(fail("The new system attributes do not match the original. Use Save as."));
        }
    }
    for key in previous {
        if [
            b"security.capability".as_slice(),
            b"security.ima",
            b"security.evm",
        ]
        .contains(&key.as_slice())
        {
            return Err(fail(
                "Signed files and files with special permissions must be saved under a new name",
            ));
        }
        let name = OsStr::from_bytes(&key);
        let value = read(old, name)?;
        if read(new, name).is_ok_and(|v| v == value) {
            continue;
        }
        // Do not apply system capabilities or signature metadata to new
        // contents. Preserve the existing file and ask for Save As instead.
        if !key.starts_with(b"user.")
            && key != b"system.posix_acl_access"
            && !key.starts_with(b"com.apple.")
        {
            return Err(fail(
                "Could not safely preserve system attributes. Use Save as.",
            ));
        }
        fsetxattr(new, name, &value, XattrFlags::empty())?;
    }
    Ok(())
}
#[cfg(windows)]
fn publish(temp: &Path, target: &Path, replace: bool) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, ReplaceFileW, MOVEFILE_WRITE_THROUGH,
    };
    fn wide(p: &Path) -> Vec<u16> {
        p.as_os_str().encode_wide().chain([0]).collect()
    }
    let src = wide(temp);
    let dest = wide(target);
    // Same-volume rename. ReplaceFileW preserves the old file's ACL and
    // supported attributes/streams. No delete-and-copy or destructive fallback.
    let ok = unsafe {
        if replace {
            ReplaceFileW(dest.as_ptr(), src.as_ptr(), null(), 0, null(), null())
        } else {
            MoveFileExW(src.as_ptr(), dest.as_ptr(), MOVEFILE_WRITE_THROUGH)
        }
    };
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}
#[cfg(not(windows))]
fn publish(temp: &Path, target: &Path, replace: bool) -> io::Result<()> {
    if replace {
        fs::rename(temp, target)
    } else {
        // Prefer atomic no-replace rename on capable filesystems. The hard-link
        // fallback also cannot overwrite a racing newly-created destination.
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        {
            use rustix::{
                fs::{renameat_with, RenameFlags, CWD},
                io::Errno,
            };
            match renameat_with(CWD, temp, CWD, target, RenameFlags::NOREPLACE) {
                Ok(()) => return Ok(()),
                Err(e) if e == Errno::NOSYS || e == Errno::NOTSUP || e == Errno::INVAL => {}
                Err(e) => return Err(e.into()),
            }
        }
        fs::hard_link(temp, target)
    }
}
fn sync_directory(target: &Path) {
    // A successful publish is already visible. Some filesystems do not support
    // syncing a directory; don't misreport a committed save as a failed write.
    #[cfg(unix)]
    {
        if let Ok(dir) = File::open(directory(target)) {
            let _ = dir.sync_all();
        }
    }
    #[cfg(not(unix))]
    {
        let _ = target;
    }
}
/// For an existing document the caller's semantic revision check is retained
/// in addition to rechecking the raw destination after writing the new bytes.
pub fn replace(
    target: &Path,
    bytes: &[u8],
    before_publish: impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    let mut previous = observe(target).map_err(|e| e.to_string())?;
    if let Some((_, ref original)) = previous {
        if original
            .metadata()
            .map_err(|e| e.to_string())?
            .permissions()
            .readonly()
        {
            return Err("The file is read-only".into());
        }
        // Opening without truncate respects file-level write permission/locks,
        // rather than treating writable-directory permission as an override.
        OpenOptions::new()
            .write(true)
            .open(target)
            .map_err(|e| e.to_string())?;
    }
    let (temp, file) = stage(target, bytes).map_err(|e| e.to_string())?;
    if let Some((_, ref original)) = previous {
        #[cfg(unix)]
        preserve(original, &file).map_err(|e| e.to_string())?;
        #[cfg(not(unix))]
        let _ = original;
    }
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    before_publish()?;
    let observed = observe(target).map_err(|e| e.to_string())?.map(|p| p.0);
    let expected = previous.take().map(|p| p.0);
    if observed != expected {
        return Err("The file changed while saving. The original was not overwritten.".into());
    }
    publish(&temp.0, target, expected.is_some()).map_err(|e| e.to_string())?;
    sync_directory(target);
    Ok(())
}
/// New sidecars are never opened for truncation, including on short writes.
pub fn create_only(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let (temp, file) = stage(target, bytes)?;
    file.sync_all()?;
    drop(file);
    publish(&temp.0, target, false)?;
    sync_directory(target);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Area(PathBuf);
    impl Area {
        fn new() -> Self {
            let p =
                std::env::temp_dir().join(format!("instant-atomic-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
        fn clean(&self) {
            assert!(!fs::read_dir(&self.0).unwrap().flatten().any(|e| e
                .file_name()
                .to_string_lossy()
                .starts_with(".instant-tex-save-")));
        }
    }
    impl Drop for Area {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn create_and_replace_whole_document() {
        let d = Area::new();
        let p = d.0.join("synthetic.tex");
        replace(&p, b"first", || Ok(())).unwrap();
        replace(&p, b"second", || Ok(())).unwrap();
        assert_eq!(fs::read(p).unwrap(), b"second");
        d.clean();
    }
    #[test]
    fn check_rejection_keeps_original_and_removes_staging() {
        let d = Area::new();
        let p = d.0.join("fixture.itex");
        fs::write(&p, b"previous").unwrap();
        assert!(replace(&p, b"new", || Err("synthetic revision conflict".into())).is_err());
        assert_eq!(fs::read(&p).unwrap(), b"previous");
        d.clean();
    }
    #[test]
    fn late_same_length_independent_change_is_not_replaced() {
        let d = Area::new();
        let p = d.0.join("fixture.tex");
        fs::write(&p, b"AAAA").unwrap();
        assert!(replace(&p, b"our new data", || fs::write(&p, b"BBBB")
            .map_err(|e| e.to_string()))
        .is_err());
        assert_eq!(fs::read(&p).unwrap(), b"BBBB");
        d.clean();
    }
    #[test]
    fn concurrently_created_new_destination_wins() {
        let d = Area::new();
        let p = d.0.join("new-file.tex");
        assert!(replace(&p, b"ours", || fs::write(&p, b"first creator")
            .map_err(|e| e.to_string()))
        .is_err());
        assert_eq!(fs::read(&p).unwrap(), b"first creator");
        d.clean();
    }
    #[test]
    fn sidecar_is_new_only() {
        let d = Area::new();
        let p = d.0.join("synthetic.bib");
        create_only(&p, b"one").unwrap();
        assert!(create_only(&p, b"two").is_err());
        assert_eq!(fs::read(&p).unwrap(), b"one");
        d.clean();
    }
    #[cfg(unix)]
    #[test]
    fn keeps_unix_access_bits_and_owner() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let d = Area::new();
        let p = d.0.join("protected.tex");
        fs::write(&p, b"previous").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o640)).unwrap();
        let old = fs::metadata(&p).unwrap();
        replace(&p, b"new", || Ok(())).unwrap();
        let new = fs::metadata(&p).unwrap();
        assert_eq!(new.mode() & 0o777, 0o640);
        assert_eq!((old.uid(), old.gid()), (new.uid(), new.gid()));
        d.clean();
    }
    #[cfg(target_os = "linux")]
    #[test]
    fn retains_user_extended_attribute() {
        use rustix::fs::{fgetxattr, fsetxattr, XattrFlags};
        let d = Area::new();
        let p = d.0.join("metadata.tex");
        fs::write(&p, b"old").unwrap();
        let fd = File::open(&p).unwrap();
        match fsetxattr(&fd, "user.instant_test", b"fixture", XattrFlags::empty()) {
            Err(e) if e == rustix::io::Errno::NOTSUP => return,
            otherwise => otherwise.unwrap(),
        };
        drop(fd);
        replace(&p, b"new", || Ok(())).unwrap();
        let mut value = [0u8; 20];
        let n = fgetxattr(File::open(&p).unwrap(), "user.instant_test", &mut value[..]).unwrap();
        assert_eq!(&value[..n], b"fixture");
        d.clean();
    }
    #[cfg(unix)]
    #[test]
    fn readonly_symlink_and_aliased_inputs_are_preserved_not_replaced() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let d = Area::new();
        let p = d.0.join("original.tex");
        let alias = d.0.join("linked.tex");
        let hard = d.0.join("other-name.tex");
        fs::write(&p, b"existing").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o440)).unwrap();
        assert!(replace(&p, b"new", || Ok(())).is_err());
        fs::set_permissions(&p, fs::Permissions::from_mode(0o640)).unwrap();
        symlink(&p, &alias).unwrap();
        assert!(replace(&alias, b"new", || Ok(())).is_err());
        fs::hard_link(&p, &hard).unwrap();
        assert!(replace(&p, b"new", || Ok(())).is_err());
        assert_eq!(fs::read(&p).unwrap(), b"existing");
        assert_eq!(fs::read(&alias).unwrap(), b"existing");
        assert_eq!(fs::read(&hard).unwrap(), b"existing");
        d.clean();
    }
}
