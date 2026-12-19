//! Folder navigation is opt-in. The renderer receives a random selection ID
//! and relative names, not an unrestricted filesystem command or a saved grant.
use std::{
    fs,
    path::{Path, PathBuf},
};

const MAX_ROWS: usize = 1_000;
const MAX_INSPECTED: usize = 10_000;

#[derive(Clone, Debug)]
pub struct Project {
    pub id: String,
    root: PathBuf,
}

#[derive(Debug)]
pub struct Entry {
    pub name: String,
    pub directory: bool,
    pub editable: bool,
}

impl Project {
    pub fn choose(path: &Path, id: String) -> Result<Self, String> {
        let chosen = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
        if !chosen.is_dir() || linked(&chosen) {
            return Err("Choose a regular folder, not a link or junction.".into());
        }
        let root = path.canonicalize().map_err(|e| e.to_string())?;
        Ok(Self { id, root })
    }

    pub fn name(&self) -> String {
        self.root.file_name().unwrap_or(self.root.as_os_str()).to_string_lossy().into()
    }

    pub fn verify(&self, id: &str) -> Result<(), String> {
        if self.id == id { Ok(()) } else { Err("The selected project has changed.".into()) }
    }

    fn path(&self, relative: &str) -> Result<PathBuf, String> {
        // Relative is a /-separated wire format on both platforms. Never
        // accept native path syntax, hidden files or lossy filename rewrites.
        if relative.len() > 4096 || relative.contains(['\\', ':']) || relative.chars().any(char::is_control) {
            return Err("Invalid project path.".into());
        }
        let mut path = self.root.clone();
        let root_info = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if linked(&root_info) || !root_info.is_dir() ||
            path.canonicalize().map_err(|e| e.to_string())? != self.root {
            return Err("The project folder is no longer available.".into());
        }
        if !relative.is_empty() {
            for part in relative.split('/') {
                if !valid_part(part) {
                    return Err("Invalid project path.".into());
                }
                path.push(part);
                let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
                if linked(&metadata) { return Err("Linked items are not opened from the project tree.".into()); }
            }
        }
        let resolved = path.canonicalize().map_err(|e| e.to_string())?;
        if !resolved.starts_with(&self.root) { return Err("This item is outside the chosen project.".into()); }
        Ok(resolved)
    }

    pub fn document(&self, relative: &str) -> Result<PathBuf, String> {
        let path = self.path(relative)?;
        if !path.is_file() || !editable(&path) {
            return Err("This item is not an editable project source.".into());
        }
        Ok(path)
    }

    /// Lists the requested directory only. Child folders require another
    /// deliberate expansion; a wide folder cannot hang the desktop.
    pub fn list(&self, relative: &str) -> Result<(Vec<Entry>, bool), String> {
        let dir = self.path(relative)?;
        let mut rows = Vec::new();
        let mut truncated = false;
        for (i, entry) in fs::read_dir(dir).map_err(|e| e.to_string())?.enumerate() {
            if i >= MAX_INSPECTED || rows.len() >= MAX_ROWS {
                truncated = true;
                break;
            }
            let entry = entry.map_err(|e| e.to_string())?;
            let os_name = entry.file_name();
            let Some(name) = os_name.to_str() else { continue; };
            if !valid_part(name) { continue; }
            let Ok(metadata) = fs::symlink_metadata(entry.path()) else { continue; };
            if linked(&metadata) || !(metadata.is_dir() || metadata.is_file()) { continue; }
            rows.push(Entry { name: name.into(), directory: metadata.is_dir(), editable: metadata.is_file() && editable(&entry.path()) });
        }
        rows.sort_by(|a, b| b.directory.cmp(&a.directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name)));
        Ok((rows, truncated))
    }
}

/// Compare already-authorized tab paths without probing other files (including
/// stale files on removable or network volumes). Windows native pickers may
/// omit the device prefix used by canonicalize. Never fold filename case:
/// Windows supports per-directory case sensitivity.
pub fn same_document(a: &Path, b: &Path) -> bool {
    if a == b { return true; }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let (mut left, mut right) = (a.components(), b.components());
        if let (Some(Component::Prefix(x)), Some(Component::Prefix(y))) = (left.next(), right.next()) {
            let same_prefix = match (x.kind(), y.kind()) {
                (Prefix::Disk(l) | Prefix::VerbatimDisk(l), Prefix::Disk(r) | Prefix::VerbatimDisk(r)) => l.eq_ignore_ascii_case(&r),
                (Prefix::UNC(ls, lv) | Prefix::VerbatimUNC(ls, lv), Prefix::UNC(rs, rv) | Prefix::VerbatimUNC(rs, rv)) => ls == rs && lv == rv,
                _ => false,
            };
            return same_prefix && left.eq(right);
        }
    }
    false
}

fn valid_part(s: &str) -> bool {
    !s.is_empty() && !s.starts_with('.') && !s.contains(['\\', '/', ':'])
        && !s.chars().any(char::is_control) && (!cfg!(windows) || windows_normal_name(s))
}

/// Names must survive both verbatim Windows project paths and non-verbatim
/// save/show dialogs without aliasing (trailing dots/spaces or DOS devices).
fn windows_normal_name(name: &str) -> bool {
    if name.ends_with(['.', ' ']) || name.contains(['<','>','"','|','?','*']) { return false; }
    let stem = name.split('.').next().unwrap_or("").trim_end_matches(' ').to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") { return false; }
    !(stem.starts_with("COM") || stem.starts_with("LPT")) ||
        !matches!(stem.get(3..), Some("0"|"1"|"2"|"3"|"4"|"5"|"6"|"7"|"8"|"9"|"¹"|"²"|"³"))
}
fn editable(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|ext|
        ["tex","ltx","itex","bib","sty","cls","bst","cfg","def","txt","md"].iter().any(|e| ext.eq_ignore_ascii_case(e)))
}
fn linked(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() { return true; }
    #[cfg(windows)]
    { use std::os::windows::fs::MetadataExt; if meta.file_attributes() & 0x400 != 0 { return true; } }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
            let root = std::env::temp_dir().join(format!("instant-project-test-{}-{}", std::process::id(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
            fs::create_dir(&root).unwrap(); Self(root)
        }
    }
    impl Drop for Fixture { fn drop(&mut self) { fs::remove_dir_all(&self.0).unwrap(); } }
    #[test]
    fn windows_names_have_no_alternate_path_spellings() {
        for name in ["notes.tex.", "notes.tex ", "nul.tex", "AUX .tex", "CONIN$", "COM3.tex",
            "LPT¹.tex", "part?2.tex"] {
            assert!(!windows_normal_name(name), "{name}");
        }
        for name in ["Nul points.tex", "résultats.tex", "Compiler output.txt", "com10.tex"] {
            assert!(windows_normal_name(name), "{name}");
        }
    }
    #[test]
    fn tab_identity_needs_no_io_and_never_uses_basename_alone() {
        assert!(same_document(Path::new("/chosen/unique.tex"), Path::new("/chosen/unique.tex")));
        assert!(!same_document(Path::new("/unrelated/unique.tex"), Path::new("/chosen/unique.tex")));
        assert!(!same_document(Path::new("/chosen/UNIQUE.tex"), Path::new("/chosen/unique.tex")));
        #[cfg(windows)] {
            assert!(same_document(Path::new(r"C:\chosen\unique.tex"), Path::new(r"\\?\C:\chosen\unique.tex")));
            assert!(same_document(Path::new(r"\\server\share\unique.tex"), Path::new(r"\\?\UNC\server\share\unique.tex")));
        }
    }
    #[test]
    fn lists_one_folder_at_a_time_and_keeps_real_unicode_filenames() {
        let area=Fixture::new();
        fs::create_dir(area.0.join("chapters")).unwrap();
        fs::write(area.0.join("notes.tex"), "main").unwrap();
        fs::write(area.0.join("figure.png"), []).unwrap();
        fs::write(area.0.join("chapters/énergie.tex"), "data").unwrap();
        fs::write(area.0.join(".private"), []).unwrap();
        let root=Project::choose(&area.0,"one".into()).unwrap();
        assert_eq!(root.name(),area.0.file_name().unwrap().to_string_lossy());
        let (rows,cut)=root.list("").unwrap();
        assert!(!cut);assert_eq!(rows.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(),["chapters","figure.png","notes.tex"]);
        assert!(!rows[1].editable && rows[2].editable);
        assert!(root.list("chapters").unwrap().0[0].editable);
        assert_eq!(fs::read_to_string(root.document("chapters/énergie.tex").unwrap()).unwrap(),"data");
        assert!(root.document("figure.png").is_err());
    }
    #[test]
    fn selection_is_scoped_and_expires_when_another_is_chosen() {
        let area=Fixture::new(); let root=Project::choose(&area.0,"one".into()).unwrap();
        let other=Project::choose(&area.0,"two".into()).unwrap();assert!(root.verify(&other.id).is_err());
        assert!(root.verify(&root.id).is_ok());
        for p in ["..","/a","a//b","C:/win","foo\\bar",".hidden"] {assert!(root.list(p).is_err());}
        #[cfg(unix)] {
            let outside=Fixture::new();
            fs::write(outside.0.join("private.tex"), "not part of project").unwrap();
            std::os::unix::fs::symlink(&outside.0,area.0.join("linked-folder")).unwrap();
            assert!(Project::choose(&area.0.join("linked-folder"),"linked-root".into()).is_err());
            std::os::unix::fs::symlink(outside.0.join("private.tex"),area.0.join("linked.tex")).unwrap();
            assert!(root.list("").unwrap().0.is_empty());assert!(root.list("linked-folder").is_err());
            assert!(root.document("linked.tex").is_err());assert!(root.document("linked-folder/private.tex").is_err());
        }
    }
}
