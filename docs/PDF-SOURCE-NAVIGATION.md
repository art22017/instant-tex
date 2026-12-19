# Source navigation in compiled PDFs

During a full PDF build Instant TeX asks Tectonic for a SyncTeX map. **F5**
builds the active source snapshot; **Shift+F5** opens its last successful PDF
at the cursor. In the PDF reader, use **Locate cursor** to repeat this jump.
Double-click printed text to return to its source line. Keyboard users can
expand the page transcript and follow a source link. These commands do not
write to the source file, invoke AI, or start a network-enabled build.

Navigation is line-based, not a byte- or character-perfect selection. Text
expanded from macros can map to a call site. The native compiler stage accepts
one editor document and its supported image/bibliography assets: an external
included file is never silently opened or mistaken for the current one.
An edit to the source or attachments invalidates the result of that build.

Runs without a usable map, unmapped lines (often the preamble), unsupported
coordinate systems and scaled/rotated PDF layouts leave reading and saving
available. Source navigation is bounded to maps under 1 MiB compressed and
4 MiB expanded, 2048 pages and 70,000 map records. Reverse navigation uses
horizontal PDF text; images, margins and rotated text are not links.

The parser is retex-synctex 2.10.10 (CC0-1.0), vendored with the upstream
package checksum. Tectonic's temporary input paths are replaced with anonymous
input tags before the accepted map is cached in memory. An unaccepted, evicted
or discarded PDF cannot provide a source map to the editor.
