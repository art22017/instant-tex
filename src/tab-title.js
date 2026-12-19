// Keep the visible tail of similar long filenames without changing the
// filename, accessibility label or tab binding. Do not cut a grapheme in two.
const grapheme=globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined,{granularity:'grapheme'}) : null;
const segments=text=>grapheme?[...grapheme.segment(text)].map(({segment})=>segment):Array.from(text);

// Allow for the filename's bold 12px system type and fixed dirty/close
// space even when this file is inactive. Selection must never resize a tab.
const shortAdvance=ch=>ch.length>1?12:/[^\x00-\x7f]/.test(ch)?8.5:/[MWmw@%]/.test(ch)?9:/[ .,:;!'ilIrtfj]/.test(ch)?4.5:6.5;

export function tabTitle(name){
  const characters=segments(name), n=characters.length, dot=name.lastIndexOf('.');
  const extension=dot>0?segments(name.slice(dot)).length:0;
  let suffixCount=n>14?Math.min(8,Math.max(6,extension<=6?4+extension:7)):0;
  if(suffixCount){
    // Preserve the last complete short filename word when available (for
    // example “02.tex”); cutting through its first letter looks accidental.
    const stem=extension&&extension<=6?name.slice(0,dot):name;
    const boundary=Math.max(stem.lastIndexOf(' '),stem.lastIndexOf('-'),stem.lastIndexOf('–'),stem.lastIndexOf('—'),stem.lastIndexOf('_'));
    const word=boundary>=0?segments(name.slice(boundary+1)).length:0;
    if(word>=3&&word<=9)suffixCount=word;
  }
  const width=Math.max(94,Math.min(245,
    n<=14?Math.ceil((n>10?55:52)+1.055*characters.reduce((sum,ch)=>sum+shortAdvance(ch),0)):49+n*8));
  return {
    start:suffixCount?characters.slice(0,-suffixCount).join(''):name,
    end:suffixCount?characters.slice(-suffixCount).join(''):'',
    // Matching bounded columns for the ARIA tabs and the separate close layer.
    width,
    // Keep the full estimate for an ordinary name even in the tight rail.
    // Dropping one pixel can ellipsize a fractional-width final glyph.
    minimum:n<=14?width:94,
  };
}
