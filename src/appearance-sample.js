import {DraftRenderer} from './render.js';

const example='Period $T=2.4$ s.';
const compactMath=/^[^\\\n]{8,24}$/;
let sampleExample;

// Use a complete, already rendered excerpt, not a cropped command or an old
// preview. This specimen is inert and must not clone live links/attachments.
export function typographySample(current){
  if(current){
    const {doc,position,blocks}=current;
    let best=null,distance=1200;
    for(const b of blocks){
      if(b.kind!=='text'||!b.valid||b.stale||b.previewIssues?.length||
         !Number.isInteger(b.from)||!Number.isInteger(b.to)||b.from<0||b.to>doc.length||b.to-b.from>26||
         !/^<p>[\s\S]*<\/p>$/.test(b.html)||/<(?:a|img|object|iframe|video|audio|button|input|label|svg)\b|\sid\s*=/i.test(b.html))continue;
      const gap=Math.max(b.from-position,position-b.to,0);
      if(gap>=distance)continue;
      const source=doc.sliceString(b.from,b.to).trim();
      // Prefer a complete, short math-bearing excerpt over cutting two
      // different-looking lines out of a longer paragraph.
      if(!compactMath.test(source)||!b.html.includes('class="katex"'))continue;
      best={source,html:b.html,origin:'From this document'};distance=gap;
    }
    if(best)return best;
  }
  // The fallback is real TeX and uses the same rendering path as the document.
  return sampleExample??={source:example,html:new DraftRenderer().render(example).blocks[0].html,origin:'Type sample'};
}
