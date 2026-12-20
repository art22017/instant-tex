//! Shared native state and staging for a compile session. No UI or OS dialogs here.
use crate::{compile_core, document, pdf_sync};
use serde_json::Value;
use std::{
    collections::{HashSet, VecDeque},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use uuid::Uuid;

type Running = (Uuid, Arc<AtomicBool>);
type Artifact = (Uuid, Arc<Vec<u8>>, Option<Arc<pdf_sync::Map>>);
const LOCK_ERROR: &str = "Could not read the build state.";
const MISSING_ARTIFACT: &str = "This build is no longer available. Rebuild the document.";
const MAX_RESULTS: usize = 4;
const MAX_RESULT_BYTES: usize = 64 * 1024 * 1024;

// Least-recently-used, RAM only. Access by the opaque build id; no tab path or
// user-provided filename is used here. Cloned Arcs are in-flight saves/readers.
struct Results {
    items: VecDeque<Artifact>,
    bytes: usize,
    count_limit: usize,
    byte_limit: usize,
}
impl Results {
    const fn new(count_limit: usize, byte_limit: usize) -> Self {
        Self {
            items: VecDeque::new(),
            bytes: 0,
            count_limit,
            byte_limit,
        }
    }
    fn position(&self, id: Uuid) -> Option<usize> {
        self.items.iter().position(|(key, ..)| *key == id)
    }
    fn discard(&mut self, id: Uuid) -> bool {
        if let Some(at) = self.position(id) {
            if let Some((_, bytes, _)) = self.items.remove(at) {
                self.bytes -= bytes.len();
                return true;
            }
        }
        false
    }
    fn get(&mut self, id: Uuid) -> Option<Arc<Vec<u8>>> {
        let item = self.items.remove(self.position(id)?)?;
        let bytes = Arc::clone(&item.1);
        self.items.push_back(item);
        Some(bytes)
    }
    #[cfg(test)]
    fn insert(&mut self, id: Uuid, bytes: Vec<u8>, replaced: Option<Uuid>) -> Result<Vec<Uuid>, String> {
        self.insert_synced(id, bytes, replaced, None)
    }
    fn insert_synced(
        &mut self,
        id: Uuid,
        bytes: Vec<u8>,
        replaced: Option<Uuid>,
        sync: Option<Arc<pdf_sync::Map>>,
    ) -> Result<Vec<Uuid>, String> {
        if self.count_limit == 0
            || bytes.len() > self.byte_limit
            || bytes.len() as u64 > compile_core::MAX_PDF
        {
            return Err("The PDF exceeds the build cache limit.".into());
        }
        let mut evicted = Vec::new();
        self.discard(id);
        if let Some(old) = replaced.filter(|old| *old != id) {
            if self.discard(old) {
                evicted.push(old);
            }
        }
        self.bytes += bytes.len();
        self.items.push_back((id, Arc::new(bytes), sync));
        while self.items.len() > self.count_limit || self.bytes > self.byte_limit {
            if let Some((key, data, _)) = self.items.pop_front() {
                self.bytes -= data.len();
                evicted.push(key);
            }
        }
        Ok(evicted)
    }
}
// A finished typeset is provisional until the originating live editor has
// checked its immutable source and attachments. It cannot evict or be saved.
struct Provisional {
    id: Uuid,
    token: Uuid,
    bytes: Vec<u8>,
    replaced: Option<Uuid>,
    sync: Option<Arc<pdf_sync::Map>>,
}
struct Store {
    results: Results,
    provisional: Option<Provisional>,
}
pub struct Session {
    active: Mutex<Option<Running>>,
    store: Mutex<Store>,
}
pub struct Job<'a> {
    session: &'a Session,
    id: Uuid,
    pub cancelled: Arc<AtomicBool>,
}
impl Session {
    pub const fn new() -> Self {
        Self {
            active: Mutex::new(None),
            store: Mutex::new(Store {
                results: Results::new(MAX_RESULTS, MAX_RESULT_BYTES),
                provisional: None,
            }),
        }
    }
    pub fn begin(&self, id: Uuid) -> Result<Job<'_>, String> {
        let mut active = self.active.lock().map_err(|_| LOCK_ERROR)?;
        if active.is_some() {
            return Err("Another build is still running.".into());
        }
        // If the editor reloaded or left an acknowledgement pending, a new
        // explicit build clears the abandoned slot instead of blocking forever.
        self.store.lock().map_err(|_| LOCK_ERROR)?.provisional = None;
        let cancelled = Arc::new(AtomicBool::new(false));
        *active = Some((id, cancelled.clone()));
        Ok(Job {
            session: self,
            id,
            cancelled,
        })
    }
    pub fn cancel(&self, id: Uuid) -> Result<bool, String> {
        let active = self.active.lock().map_err(|_| LOCK_ERROR)?;
        if let Some((_, token)) = active.as_ref().filter(|e| e.0 == id) {
            token.store(true, Ordering::Release);
            return Ok(true);
        }
        Ok(false)
    }
    pub fn accept(&self, id: Uuid, token: Uuid) -> Result<Vec<Uuid>, String> {
        let mut store = self.store.lock().map_err(|_| LOCK_ERROR)?;
        if !store
            .provisional
            .as_ref()
            .is_some_and(|p| p.id == id && p.token == token)
        {
            return Err(MISSING_ARTIFACT.into());
        }
        let entry = store.provisional.take().ok_or(MISSING_ARTIFACT)?;
        store.results.insert_synced(entry.id, entry.bytes, entry.replaced, entry.sync)
    }
    pub fn discard(&self, id: Uuid, token: Uuid) -> Result<bool, String> {
        let mut store = self.store.lock().map_err(|_| LOCK_ERROR)?;
        if store
            .provisional
            .as_ref()
            .is_some_and(|p| p.id == id && p.token == token)
        {
            store.provisional = None;
            Ok(true)
        } else {
            Ok(false)
        }
    }
    pub fn source_map(&self, id:Uuid) -> Result<Option<Arc<pdf_sync::Map>>,String> {
        let store=self.store.lock().map_err(|_| LOCK_ERROR)?;
        let at=store.results.position(id).ok_or(MISSING_ARTIFACT)?;
        Ok(store.results.items[at].2.clone())
    }
    pub fn artifact(&self, id: Uuid) -> Result<Arc<Vec<u8>>, String> {
        self.store
            .lock()
            .map_err(|_| LOCK_ERROR)?
            .results
            .get(id)
            .ok_or_else(|| MISSING_ARTIFACT.into())
    }
}
impl Job<'_> {
    // Reserve at most one bounded PDF, without publishing it to the result LRU.
    #[cfg(test)]
    pub fn stage(self, bytes:Vec<u8>, replaced:Option<Uuid>)->Result<Uuid,String> {
        self.stage_synced(bytes,replaced,None)
    }
    pub fn stage_synced(self, bytes: Vec<u8>, replaced: Option<Uuid>, map: Option<pdf_sync::Map>) -> Result<Uuid, String> {
        let mut active = self.session.active.lock().map_err(|_| LOCK_ERROR)?;
        if !active
            .as_ref()
            .is_some_and(|item| item.0 == self.id && Arc::ptr_eq(&item.1, &self.cancelled))
            || self.cancelled.load(Ordering::Acquire)
        {
            return Err("Build stopped.".into());
        }
        if bytes.len() as u64 > compile_core::MAX_PDF {
            return Err("The PDF exceeds the build cache limit.".into());
        }
        // A separate native token prevents a late accept/discard from matching
        // a subsequent reservation even if its caller reuses a request id.
        let token = Uuid::new_v4();
        self.session
            .store
            .lock()
            .map_err(|_| LOCK_ERROR)?
            .provisional = Some(Provisional {
            id: self.id,
            token,
            bytes,
            replaced,
            sync: map.map(Arc::new),
        });
        *active = None;
        Ok(token)
    }
}
impl Drop for Job<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.session.active.lock() {
            if active
                .as_ref()
                .is_some_and(|e| e.0 == self.id && Arc::ptr_eq(&e.1, &self.cancelled))
            {
                *active = None;
            }
        }
    }
}

/// Receives exactly the frontend's text/attachment snapshot. Document::save also
/// validates actual image bytes, project size and paths before materializing them.
pub fn prepare(path: &Path, v: Value) -> Result<(), String> {
    let assets = v["assets"].as_object().ok_or("Invalid attachments.")?;
    if assets.len() > 200 {
        return Err("Too many attachments (limit: 200).".into());
    }
    let mut names = HashSet::new();
    for (name, entry) in assets {
        if !compile_core::valid_asset(name, entry["mime"].as_str().unwrap_or(""))
            || !names.insert(name.to_lowercase())
        {
            return Err(format!(
                "Invalid or duplicate attachment name: {name}"
            ));
        }
    }
    document::save(&path.join("main.tex"), v, || Ok(()))
}

#[cfg(test)]
mod results_tests {
    use super::*;

    #[test]
    fn cache_caps_bytes_and_count_and_evicts_least_recently_read() {
        let mut cache = Results::new(3, 8);
        let [a, b, c, d, e] = [0; 5].map(|_| Uuid::new_v4());
        assert!(cache.insert(a, vec![1; 2], None).unwrap().is_empty());
        assert!(cache.insert(b, vec![2; 2], None).unwrap().is_empty());
        assert!(cache.insert(c, vec![3; 2], None).unwrap().is_empty());
        let held = cache.get(a).unwrap();
        assert_eq!(cache.insert(d, vec![4; 2], None).unwrap(), [b]);
        assert!(cache.get(b).is_none());
        assert_eq!(cache.insert(e, vec![5; 6], None).unwrap(), [c, a]);
        assert_eq!(held.as_slice(), &[1, 1]); // already-started save can finish safely
        assert_eq!(cache.get(d).unwrap().as_slice(), &[4, 4]);
        assert_eq!(cache.bytes, 8);
        assert!(cache.insert(b, vec![0; 9], None).is_err());
        assert_eq!(cache.bytes, 8);
    }

    #[test]
    fn obsolete_reservation_does_not_displace_a_full_live_cache() {
        let session = Session::new();
        let ids = [0; MAX_RESULTS].map(|_| Uuid::new_v4());
        for (i, id) in ids.iter().copied().enumerate() {
            let token = session
                .begin(id)
                .unwrap()
                .stage(vec![i as u8], None)
                .unwrap();
            assert!(session.artifact(id).is_err());
            assert!(session.accept(id, token).unwrap().is_empty());
        }
        let obsolete = Uuid::new_v4();
        let token = session
            .begin(obsolete)
            .unwrap()
            .stage(vec![0], Some(ids[0]))
            .unwrap();
        assert!(session.artifact(obsolete).is_err());
        assert!(!session.discard(obsolete, Uuid::new_v4()).unwrap());
        assert!(session.discard(obsolete, token).unwrap());
        assert!(session.accept(obsolete, token).is_err());
        for (i, id) in ids.iter().copied().enumerate() {
            assert_eq!(session.artifact(id).unwrap().as_slice(), &[i as u8]);
        }
        let current = session
            .begin(obsolete)
            .unwrap()
            .stage(vec![10], None)
            .unwrap();
        assert_eq!(session.accept(obsolete, current).unwrap(), [ids[0]]);
    }

    #[test]
    fn a_late_acknowledgement_cannot_accept_or_discard_a_reused_request_id() {
        let session = Session::new();
        let id = Uuid::new_v4();
        let old = session.begin(id).unwrap().stage(vec![1], None).unwrap();
        let current = session.begin(id).unwrap().stage(vec![2], None).unwrap();
        assert_ne!(old, current);
        assert!(!session.discard(id, old).unwrap());
        assert!(session.accept(id, old).is_err());
        assert!(session.artifact(id).is_err());
        assert!(session.accept(id, current).unwrap().is_empty());
        assert_eq!(session.artifact(id).unwrap().as_slice(), &[2]);
        assert!(!session.discard(id, current).unwrap());
    }

    #[test]
    fn replacing_one_build_preserves_the_other_and_has_no_duplicate_handles() {
        let mut cache = Results::new(4, 64);
        let [a, b, c] = [0; 3].map(|_| Uuid::new_v4());
        cache.insert(a, vec![1], None).unwrap();
        cache.insert(b, vec![2], None).unwrap();
        assert_eq!(cache.insert(c, vec![3], Some(a)).unwrap(), [a]);
        assert!(cache.get(a).is_none());
        assert_eq!(cache.get(b).unwrap().as_slice(), &[2]);
        assert_eq!(cache.get(c).unwrap().as_slice(), &[3]);
        assert!(cache.insert(c, vec![4], Some(c)).unwrap().is_empty());
        assert_eq!(cache.items.len(), 2);
        assert_eq!(cache.bytes, 2);
    }
}

// Only for a confirmed LuaLaTeX project. Keep the in-memory source and
// attachments authoritative, and never copy output, caches or linked trees.
pub fn stage_lua_project(root: &Path, dest: &Path) -> Result<(), String> {
    use std::fs;
    let mut bytes = 0u64;
    let mut count = 0usize;
    let stage = || -> std::io::Result<()> {
        for folder in ["", "fonts"] {
            let source = root.join(folder);
            if !folder.is_empty() {
                let meta = match source.symlink_metadata() {
                    Ok(m) => m,
                    Err(e) if e.kind()==std::io::ErrorKind::NotFound => continue,
                    Err(e) => return Err(e),
                };
                if !meta.is_dir() || linked(&meta) { continue; }
            }
            for entry in fs::read_dir(source)? {
                let path=entry?.path();
                let ext=path.extension().and_then(|v|v.to_str()).unwrap_or("").to_ascii_lowercase();
                let font=matches!(ext.as_str(),"ttf"|"otf"|"ttc"|"pfb"|"tfm");
                if !font && (!folder.is_empty() || !matches!(ext.as_str(),
                    "sty"|"cls"|"lua"|"def"|"clo"|"cfg"|"fd"|"tex"|"bib"|"bst"|"ldf")) { continue; }
                let target=dest.join(folder).join(path.file_name().unwrap());
                if target.exists() {continue;}
                let meta=path.symlink_metadata()?;
                if !meta.is_file() || linked(&meta) {continue;}
                count+=1;
                bytes=bytes.saturating_add(meta.len());
                if count>1024 || bytes>256*1024*1024 {
                    return Err(std::io::Error::other("Local TeX dependencies exceed 1024 files or 256 MiB"));
                }
                fs::create_dir_all(dest.join(folder))?;
                let mut file=fs::File::open(&path)?;
                let mut out=fs::File::create_new(target)?;
                std::io::copy(&mut file,&mut out)?;
            }
        }
        Ok(())
    };
    fn linked(m:&fs::Metadata)->bool {
        #[cfg(windows)] {use std::os::windows::fs::MetadataExt; m.file_attributes()&0x400!=0}
        #[cfg(not(windows))] {m.is_symlink()}
    }
    let mut stage=stage;
    stage().map_err(|e|format!("Cannot prepare local LuaLaTeX packages: {e}"))
}
