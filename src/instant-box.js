import {groupAt} from './tex-structure.js';

export const isInstantBox=name=>name==='\\makebox'||name==='\\raisebox'||name==='\\framebox';
const space=(s,at)=>{while(at<s.length&&/\s/.test(s[at]))at++;return at;};
const optional=(s,at)=>s[space(s,at)]==='['?groupAt(s,at,'[',']'):null;
const alignments={l:'left',c:'center',r:'right'};
const liftLimit={em:1.5,ex:3,pt:18,bp:18};

// Inline boxes may contain ordinary recursively-typed text. Accept only
// finite, constant sizes in known units; never interpolate TeX into CSS.
export function readInstantBox(source,at,name){
  if(name==='\\raisebox'){
    const lift=groupAt(source,at),height=optional(source,lift.end),depth=height&&optional(source,height.end);
    const body=groupAt(source,depth?.end??height?.end??lift.end);
    // Approximate a plain, bounded baseline shift. TeX's optional strut
    // dimensions and computed/large shifts don't map to this inline box.
    const match=/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(em|ex|pt|bp)$/.exec(lift.value.trim());
    const amount=Number(match?.[1]),unit=match?.[2];
    if(height||!Number.isFinite(amount)||Math.abs(amount)>liftLimit[unit])return {body,layout:null};
    return {body,layout:{lift:amount+(unit==='bp'?'pt':unit)}};
  }
  const width=optional(source,at);
  if(!width)return {body:groupAt(source,at),layout:name==='\\framebox'?null:{}};
  const position=optional(source,width.end),body=groupAt(source,position?.end??width.end);
  if(name==='\\framebox')return {body,layout:null};
  const value=/^\+?(\d+(?:\.\d*)?|\.\d+)\s*(em|ex|pt|bp|mm|cm|in|pc)$/.exec(width.value.trim());
  const alignment=position?.value.trim()??'c',align=Object.hasOwn(alignments,alignment)?alignments[alignment]:null;
  const amount=Number(value?.[1]),unit=value?.[2];
  if(!align||!Number.isFinite(amount)||amount>10000)return {body,layout:null};
  return {body,layout:{width:unit==='bp'?amount+'pt':amount+unit,align}};
}

// Never evaluate an unknown command's argument as authored output. Preserve
// its literal spelling, including balanced groups, and resume the prose.
export function literalInlineEnd(source,at){
  for(let n=0;n<9;n++){
    const next=space(source,at),open=source[next];
    if(open!=='['&&open!=='{'&&open!=='(')break;
    // Whitespace-separated parentheses in prose are not necessarily args.
    if(open==='('&&next!==at)break;
    try{at=groupAt(source,next,open,{'[':']','{':'}','(':')'}[open]).end;}
    catch{break;}
  }
  return at;
}
