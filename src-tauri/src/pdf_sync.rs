//! Coordinates for an accepted, immutable PDF build. No path supplied by a
//! document or a renderer is opened. Only the job's own sidecar is read.
use flate2::read::MultiGzDecoder;
use retex_synctex::Synctex;
use serde_json::{json, Value};
use std::{
    collections::HashSet, fmt::Write as _, fs, io::Read, path::Path,
};

const MAX_COMPRESSED: u64 = 1024 * 1024;
const MAX_PLAIN: u64 = 4 * 1024 * 1024;
const MAX_RECORDS: usize = 70_000;
const MAX_PAGES: u32 = 2048;
const EDITOR: &str = "editor-source";

pub struct Map {
    data: Synctex,
    mapped: HashSet<u32>,
    origin: f32,
}
/// Missing/unsupported/oversize SyncTeX disables navigation, not PDF export.
pub fn read_job(dir: &Path, lines: usize) -> Option<Map> {
    let path = dir.join("main.synctex.gz");
    let info = fs::symlink_metadata(&path).ok()?;
    if !info.is_file() || info.len() > MAX_COMPRESSED { return None; }
    let file = fs::File::open(path).ok()?.take(MAX_COMPRESSED + 1);
    let mut raw = Vec::new();
    MultiGzDecoder::new(file).take(MAX_PLAIN + 1).read_to_end(&mut raw).ok()?;
    if raw.len() as u64 > MAX_PLAIN { return None; }
    parse(std::str::from_utf8(&raw).ok()?, &dir.join("main.tex"), lines)
}
fn is_staged_input(input: &str, staged: &Path) -> bool {
    let replace = |s: &str| s.strip_prefix(r"\\?\").unwrap_or(s).replace('\\', "/");
    // Tectonic and external TeX engines may write an absolute job path. The equivalent relative
    // main.tex and ./main.tex are relative to the private compiler directory.
    let p = replace(input);
    let refpath = replace(staged.to_str().unwrap_or(""));
    // TeX Live may print /work/job/./main.tex. Normalize only this
    // spelling at the final component; never resolve symlinks or '..' paths.
    let p=p.strip_suffix("/./main.tex").map(|dir|format!("{dir}/main.tex")).unwrap_or(p);
    p == "main.tex" || p == "./main.tex" || p == refpath
        || (cfg!(windows) && !refpath.is_empty() && p.eq_ignore_ascii_case(&refpath))
}
fn parse(raw: &str, staged: &Path, line_count: usize) -> Option<Map> {
    if !raw.starts_with("SyncTeX Version:1\n") && !raw.starts_with("SyncTeX Version:1\r\n") { return None; }
    let mut own = None;
    let mut input_tags = HashSet::new();
    let mut page = 0u32;
    let mut records = 0usize;
    let mut flags = 0u8;
    // XeTeX's XDV origin is one TeX inch inside the page. xdvipdfmx
    // preserves that translation at the default scale. Accept only this
    // exact pair of offsets, with no magnification or custom transform.
    let mut origin = None;
    for s in raw.lines() {
        records += 1;
        if records > MAX_RECORDS || s.len() > 4096 { return None; }
        if let Some(s) = s.strip_prefix("Input:") {
            let (tag, file) = s.split_once(':')?;
            let tag: u32 = tag.parse().ok()?;
            if input_tags.len() >= 2048 || !input_tags.insert(tag) { return None; }
            if is_staged_input(file, staged) {
                if own.is_some_and(|t| t != tag) { return None; }
                own = Some(tag);
            }
        } else if let Some(n) = s.strip_prefix('{') {
            let n: u32 = n.parse().ok()?;
            if n != page + 1 || n > MAX_PAGES { return None; }
            page = n;
        } else if let Some(output) = s.strip_prefix("Output:") {
            if origin.is_some() { return None; }
            origin = Some(match output {"pdf"=>0.0, "xdv"=>72.0, _=>return None});
            flags |= 1;
        }
        else if s == "Magnification:1000" { flags |= 2; }
        else if s == "Unit:1" { flags |= 4; }
        else if s.starts_with("X Offset:") || s.starts_with("Y Offset:") {
            let (_,offset)=s.split_once(':')?;
            let expected=if origin? == 0.0 {"0"} else {"4736287"};
            let bit=if s.starts_with('X') {8} else {16};
            if offset!=expected || flags & bit != 0 {return None;}
            flags |= bit;
        }
        // retex uses ordinary scaled TeX points and full coordinates.
        // Never apply them to an unsupported transformation or PDF form.
        else if ["Magnification:", "Unit:", "X Offset:", "Y Offset:", "<", ">", "f"].iter().any(|p|s.starts_with(p))
            || s.contains(",=") { return None; }
    }
    let own = own?;
    if page == 0 || flags != 31 { return None; }
    let mut clean = String::new();
    clean.push_str("SyncTeX Version:1\nInput:1:editor-source\nInput:2:excluded-input\n");
    let mut mapped = HashSet::new();
    let mut stack = Vec::new();
    let mut active_page = false;
    for s in raw.lines() {
        let c = *s.as_bytes().first().unwrap_or(&0);
        match c {
            b'{' => {
                if active_page || !stack.is_empty() { return None; }
                active_page=true;
                writeln!(clean, "{s}").ok()?;
            }
            b'}' => {
                if !active_page || !stack.is_empty() {return None;}
                active_page=false;
                writeln!(clean, "{s}").ok()?;
            }
            b')'|b']' => {
                if stack.pop()? != if c==b')' {b'('} else {b'['} {return None;}
                writeln!(clean, "{s}").ok()?;
            }
            b'['|b'('|b'h'|b'x'|b'k'|b'g'|b'$' => {
                let (tag, rest) = s[1..].split_once(',')?;
                let tag: u32 = tag.parse().ok()?;
                let mut fields = rest.split(':');
                let n: u32 = fields.next()?.parse().ok()?;
                let coords: Vec<_> = fields.collect();
                if coords.is_empty() || coords.len()>2 || coords.iter().any(|p| {
                    let nums:Vec<_> = p.split(',').collect();
                    nums.is_empty() || nums.len()>3 || nums.iter().any(|v|v.parse::<i32>().is_err())
                }) { return None; }
                let mine = tag == own && n > 0 && n as usize <= line_count;
                if !active_page { return None; }
                if matches!(c,b'('|b'[') {
                    if stack.len()>=256 {return None;} stack.push(c);
                } else if mine && stack.last()==Some(&b'(') {
                    // Only eligible if the upstream lookup will match THIS
                    // line (its ordinary fallback finds neighbouring lines).
                    mapped.insert(n);
                }
                writeln!(clean, "{}{},{}", c as char, if mine { 1 } else { 2 }, rest).ok()?;
            }
            _ => {}
        }
    }
    if mapped.is_empty() || active_page || !stack.is_empty() { return None; }
    let data = Synctex::parse(clean.as_bytes()).ok()?;
    Some(Map {data,mapped,origin:origin?})
}
impl Map {
    pub fn forward(&self, line: u32) -> Option<Value> {
        if !self.mapped.contains(&line) { return None; }
        let rects = self.data.forward(EDITOR,line,None);
        let pg = rects.first()?.0;
        let points: Vec<_> = rects.iter().filter(|(p,r)| *p==pg && r.height>0.0 && r.width>0.0)
            .take(64).map(|(_,r)| [r.x+self.origin,r.y+self.origin,r.width,r.height]).collect();
        (!points.is_empty()).then(|| json!({"page":pg+1,"rects":points}))
    }
    pub fn inverse(&self, page:u32, x:f32, y:f32) -> Option<u32> {
        if !x.is_finite() || !y.is_finite() || x<0.0 || y<0.0 || x>32768.0 || y>32768.0 { return None; }
        let found = self.data.inverse(page.checked_sub(1)?,x-self.origin,y-self.origin)?;
        (found.file==EDITOR && self.mapped.contains(&found.line)).then_some(found.line)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const RAW:&str="SyncTeX Version:1\nInput:1:/job/main.tex\nInput:2:/elsewhere/main.tex\nOutput:pdf\nMagnification:1000\nUnit:1\nX Offset:0\nY Offset:0\nContent:\n{1\n(1,9:8000000,8000000:18000000,450000,100000\nx1,8:8100000,8000000\n)\n(2,2:8000000,12000000:18000000,450000,100000\nx2,2:8100000,12000000\n)\n}1\nPostamble:\n";
    #[test] fn only_staged_input_and_actual_line() {
        let map=parse(RAW,Path::new("/job/main.tex"),9).unwrap();
        assert!(parse(&RAW.replace("/job/main.tex","/job/./main.tex"),Path::new("/job/main.tex"),9).is_some());
        assert!(parse(&RAW.replace("/job/main.tex","/elsewhere/./main.tex"),Path::new("/job/main.tex"),9).is_none());
        assert_eq!(map.forward(8).unwrap()["page"],1);
        assert!(map.forward(1).is_none());
        assert_eq!(map.inverse(1,123.,120.),Some(8));
        assert_eq!(map.inverse(1,123.,182.),None);
        assert_eq!(map.inverse(0,123.,120.),None);
        assert_eq!(map.inverse(2,123.,120.),None);
    }
    #[test] fn preflight_rejects_duplicate_tags_and_malformed_boxes(){
        for changed in [RAW.replace("Input:2:/elsewhere/main.tex","Input:1:/elsewhere/main.tex"),
                        RAW.replace("}1",")\n}1"), RAW.replace("{1","{1\n{2")]{
            assert!(parse(&changed,Path::new("/job/main.tex"),9).is_none());
        }
    }
    #[test] fn xdv_coordinates_match_the_converted_pdf_in_both_directions(){
        let staged=Path::new("/job/main.tex");
        let raw=RAW.replace("Output:pdf","Output:xdv").replace("Offset:0","Offset:4736287");
        let xdv=parse(&raw,staged,9).unwrap();
        let pdf=parse(RAW,staged,9).unwrap();
        for axis in 0..2 {
            let coord=|m:&Map|m.forward(8).unwrap()["rects"][0][axis].as_f64().unwrap();
            assert!((coord(&xdv)-coord(&pdf)-72.0).abs()<0.001);
        }
        assert_eq!(xdv.inverse(1,195.,192.),Some(8));
        assert!(parse(&raw.replace("Y Offset:4736287","Y Offset:0"),staged,9).is_none());
    }
    #[test] fn map_shares_the_artifact_receipt_and_eviction_lifetime(){
        use crate::compile_session::Session;
        use uuid::Uuid;
        let id=Uuid::new_v4();let map=parse(RAW,Path::new("/job/main.tex"),9).unwrap();
        let s=Session::new();
        let token=s.begin(id).unwrap().stage_synced(vec![1],None,Some(map)).unwrap();
        assert!(s.source_map(id).is_err());
        assert!(s.accept(id,Uuid::new_v4()).is_err());
        s.accept(id,token).unwrap();
        assert!(s.source_map(id).unwrap().unwrap().forward(8).is_some());
        let next=Uuid::new_v4();
        let swap=s.begin(next).unwrap().stage_synced(vec![2],Some(id),None).unwrap();
        assert!(s.source_map(id).is_ok());
        s.accept(next,swap).unwrap();
        assert!(s.source_map(id).is_err());
        assert!(s.source_map(next).unwrap().is_none());
    }
    #[test] fn rejects_other_inputs_stretched_coordinates_and_unbounded_pages() {
        assert!(parse(RAW,Path::new("/other/main.tex"),9).is_none());
        for (a,b) in [("{1","{4294967295"),("Unit:1","Unit:2"),("Y Offset:0","Y Offset:12"),("8000000,8000000","8000000,=")] {
            assert!(parse(&RAW.replace(a,b),Path::new("/job/main.tex"),9).is_none());
        }
    }
}
