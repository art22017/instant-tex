# retex-synctex

Reads the SyncTeX data that retex, LuaTeX and pdfTeX write (`-synctex`),
in both directions: from a line of a source file to the rectangles of
the PDF where its text is, and from a point of a PDF page to the source
line that made it. Pure Rust, without I/O; it builds for
`wasm32-unknown-unknown`.

```rust
let sync = retex_synctex::Synctex::parse(&std::fs::read("paper.synctex.gz")?)?;
for (page, rect) in sync.forward("paper.tex", 42, None) {
    println!("page {page}: {rect:?}");
}
if let Some(place) = sync.inverse(0, 200.0, 300.0) {
    println!("{}:{}", place.file, place.line);
}
# Ok::<(), Box<dyn std::error::Error>>(())
```
