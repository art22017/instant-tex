// An optional reading measure, not a pagination or TeX layout engine.
// Convert only explicitly declared simple text width / horizontal geometry.
import {instantLex} from './instant-lex.js';
const paperMm = {a4paper:210,a5paper:148,letterpaper:215.9,legalpaper:215.9};
const toMm = {mm:1,cm:10,in:25.4,pt:25.4/72.27,bp:25.4/72};
function mm(raw){
  const m=/^\s*(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|in|pt|bp)\s*$/i.exec(raw??'');
  return m?Number(m[1])*toMm[m[2].toLowerCase()]:null;
}
function fields(raw){
  const out=[];let start=0,depth=0;
  for(let i=0;i<raw.length;i++){
    if(raw[i]==='{')depth++;else if(raw[i]==='}'){if(--depth<0)return null;}
    else if(raw[i]===','&&!depth){out.push(raw.slice(start,i).trim());start=i+1;}
  }
  if(depth)return null;
  out.push(raw.slice(start).trim());return out;
}
export function instantPrintMeasure(source){
  const bounded=String(source).slice(0,32000).replace(/(\\[^\r\n])|%[^\r\n]*/g,(all,escaped)=>escaped||'');
  const head=bounded.split(/\\begin\s*\{document\}/,1)[0];
  const options=/\\documentclass\s*\[([^\]]*)\]\s*\{/.exec(head)?.[1]||'';
  const geometry=[...head.matchAll(/\\usepackage\s*(?:\[([^\]]*)\]\s*)?\{geometry\}/g)];
  const classOptions=options.split(',').map(s=>s.trim());
  const paper=classOptions.find(s=>Object.hasOwn(paperMm,s))||'a4paper';
  const fallback={mm:paperMm[paper]-50,explicit:false};
  if(geometry.length!==1||/\\(?:newgeometry|restoregeometry|geometry\s*\{|pagestyle\s*\{|setlength\s*\{\\(?:textwidth|paperwidth|oddsidemargin|evensidemargin))/.test(bounded))
    return fallback;
  const opts=fields(geometry[0][1]||'');if(!opts||opts.includes('landscape')||classOptions.includes('landscape'))return fallback;
  const declared=opts.find(s=>Object.hasOwn(paperMm,s))||paper;
  const read=(key)=>{
    const matches=opts.filter(s=>s.split('=',1)[0].trim()===key);
    return matches.length===1?matches[0].slice(matches[0].indexOf('=')+1).trim():null;
  };
  if(read('layout')||read('layoutwidth')||read('bindingoffset')||read('hscale')||read('total')||read('width'))return fallback;
  const width=mm(read('textwidth'));
  const all=mm(read('margin')),horizontal=read('hmargin');
  let left=mm(read('left')),right=mm(read('right'));
  if(horizontal){
    const value=horizontal.replace(/^\{(.*)\}$/,'$1').split(',');
    if(value.length>2)return fallback;
    left??=mm(value[0]);right??=mm(value.at(-1));
  }
  left??=all;right??=all;
  const paperWidth=mm(read('paperwidth'))??paperMm[declared];
  const candidate=width??(left!==null&&right!==null?paperWidth-left-right:null);
  return candidate!==null&&Number.isFinite(candidate)&&candidate>=50&&candidate<=300&&candidate<=paperWidth?
    {mm:Math.round(candidate*10)/10,explicit:true}:fallback;
}

// Print width may annotate an actual standalone source command between two
// known live blocks. This deliberately does not infer a physical page break,
// interpret macros, or guess where commands embedded inside a block land.
export function authoredPageBreakGuides(source,blocks,bodyStart,bodyEnd){
  const guides=new Set();
  if(!source.includes('\\newpage')||!Number.isSafeInteger(bodyStart)||bodyStart<0||blocks.length<2)return guides;
  const structure=instantLex(source.slice(bodyStart,bodyEnd??source.length)).structure;
  const environments=[];
  let next=0,depth=0,conditional=0,math='';
  for(const match of structure.matchAll(/\\(?:(begin|end)\s*\{([^}\r\n]+)\}|[A-Za-z]+|[^\r\n])|\${1,2}|[{}]/g)){
    const token=match[0];
    if(match[1]==='begin'){environments.push(match[2]);continue;}
    if(match[1]==='end'){if(environments.pop()!==match[2])break;continue;}
    if(token==='{'||token==='\\begingroup'||token==='\\bgroup'){depth++;continue;}
    if(token==='}'||token==='\\endgroup'||token==='\\egroup'){if(--depth<0)break;continue;}
    if(token==='\\fi'){if(--conditional<0)break;continue;}
    if(token!=='\\iff'&&/^\\if[A-Za-z]*$/.test(token)){conditional++;continue;}
    if(token===math){math='';continue;}
    if(!math){const close={'$':'$','$$':'$$','\\(':'\\)','\\[':'\\]'}[token];if(close){math=close;continue;}}
    if(token!=='\\newpage'||environments.length||depth||conditional||math)continue;
    const lineStart=structure.lastIndexOf('\n',match.index-1)+1;
    const end=structure.indexOf('\n',match.index),lineEnd=end<0?structure.length:end;
    if(!/^[\t ]*\\newpage[\t ]*\r?$/.test(structure.slice(lineStart,lineEnd)))continue;
    const from=bodyStart+lineStart,to=bodyStart+lineEnd;
    while(next<blocks.length&&blocks[next].from<from)next++;
    const before=blocks[next-1],after=blocks[next];
    if(before?.valid&&after?.valid&&!before.stale&&!after.stale&&before.html&&after.html&&
        Number.isSafeInteger(before.to)&&before.to<=from&&after.from>=to)guides.add(before.from);
  }
  return guides;
}
