// Lightweight structural scanner. No TeX process, filesystem or macro execution.
import {instantLex} from './instant-lex.js';
import {findFloatCaptions} from './float-caption.js';
export const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function groupAt(s,pos,open='{',close='}'){
  while(/\s/.test(s[pos]||'')&&pos<s.length)pos++;
  if(s[pos]!==open)throw new Error(`Expected ${open}`);
  const start=++pos;let depth=1;
  for(;pos<s.length;pos++){if(s[pos]==='\\'){pos++;continue;}if(s[pos]===open)depth++;if(s[pos]===close&&!--depth)return{value:s.slice(start,pos),end:pos+1};}
  throw new Error(`Unclosed ${open}`);
}
export function commandArgs(s,pos,count=1){const args=[];for(let i=0;i<count;i++){const g=groupAt(s,pos);args.push(g.value);pos=g.end;}return{args,end:pos};}
export function splitTop(s,separator){
  const out=[];let start=0,depth=0,env=0;
  for(let i=0;i<s.length;i++){
    if(s[i]==='\\'){
      const m=/^\\(begin|end)\{[^}]+\}/.exec(s.slice(i));if(m){env+=m[1]==='begin'?1:-1;i+=m[0].length-1;continue;}
      if(separator==='\\\\'&&s[i+1]==='\\'&&!depth&&!env){out.push(s.slice(start,i));i++;const space=/^\[[^\]]*\]/.exec(s.slice(i+1));if(space)i+=space[0].length;start=i+1;continue;}
      i++;continue;
    }
    if(s[i]==='{')depth++;if(s[i]==='}')depth--;
    if(separator==='&'&&s[i]==='&'&&!depth&&!env){out.push(s.slice(start,i));start=i+1;}
  }out.push(s.slice(start));return out;
}
export function stripCommand(s,name,onValue=()=>{},preserve=false){
  const re=new RegExp('\\\\'+name+'\\s*\\{','g');let m,out='',pos=0;
  const tokens=s.includes('\\verb')?instantLex(s).structure:s;
  while((m=re.exec(tokens))){const g=groupAt(s,re.lastIndex-1);out+=s.slice(pos,m.index)+(preserve?' '.repeat(g.end-m.index):'');onValue(g.value,m.index);pos=g.end;re.lastIndex=pos;}
  return out+s.slice(pos);
}
const mathNames=new Set(['align','align*','aligned','gather','gather*','equation','equation*','multline','multline*','flalign','flalign*','alignat','alignat*','alignedat','gathered']);
const printControlLine=/^\s*\\(?:(?:newpage|clearpage|cleardoublepage)|(?:pagebreak|nopagebreak)(?:\s*\[[0-4]\])?)\s*$/;
const structural=new Set(['figure','figure*','table','table*','tabular','itemize','enumerate','description','thebibliography','verbatim','verbatim*',...mathNames]);
function environment(s,start,limit){
  const re=/\\(begin|end)\{([^}]+)\}/g;re.lastIndex=start;let depth=0,m,first;
  while((m=re.exec(s))&&m.index<limit){if(!first)first=m;if(m[1]==='begin')depth++;else if(!--depth){if(m[2]!==first[2])throw new Error(`Expected \\end{${first[2]}}`);return{env:first[2],bodyStart:start+first[0].length,end:m.index,to:re.lastIndex};}}
  return{env:first?.[2],bodyStart:start+(first?.[0].length||0),end:limit,to:limit,incomplete:true};
}
export function scan(source,{prepared=false,base=0,depth=0,printPageBreaks=false}={}){
  if(depth>20)throw new Error('Too many nested environments');
  const shaped=instantLex(source);let s=shaped.cooked,t=shaped.structure;
  const hide=(from,to)=>{
    const blank=t.slice(from,to).replace(/[^\r\n]/g,' ');
    s=s.slice(0,from)+blank+s.slice(to);t=t.slice(0,from)+blank+t.slice(to);
  };
  if(!prepared){
    const begin=/\\begin[ \t]*\{document\}/.exec(t);
    if(begin)hide(0,begin.index+begin[0].length);
    else for(const m of t.matchAll(/\\(?:documentclass|usepackage)(?:\[[^\]]*\])?\{[^}]*\}/g))hide(m.index,m.index+m[0].length);
    for(const m of t.matchAll(/\\end[ \t]*\{document\}/g))hide(m.index,m.index+m[0].length);
  }
  const blocks=[];
  function text(start,end){
    const piece=s.slice(start,end);const re=/[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;let m;
    while((m=re.exec(piece))){let pending='',offset=start+m.index,pendingStart=offset,pendingEnd=offset;
      const flush=()=>{if(pending.trim())blocks.push({kind:'text',raw:pending.trim(),from:base+pendingStart,to:base+pendingEnd});pending='';};
      const append=(line,at,end)=>{if(!pending)pendingStart=at;pending+=line+'\n';pendingEnd=end;};
      for(const line of m[0].split('\n')){
        const next=offset+line.length+1,lineEnd=Math.min(end,next-1);
        if(!printPageBreaks&&printControlLine.test(line)){offset=next;continue;}
        if(!line.trim()){flush();offset=next;continue;}
        const heading=/^\s*\\(section|subsection|subsubsection)(\*?)\s*(?=\{)/.exec(line),md=/^\s*(#{1,3})\s+(.+)\s*$/.exec(line);
        if(heading){
          flush();
          const title=groupAt(line,heading[0].length);
          let after=title.end,label;
          // A conventional same-line label still points to the heading.
          while((label=/^\s*\\label\s*(?=\{)/.exec(line.slice(after))))
            after=groupAt(line,after+label[0].length).end;
          const body=after+(/^\s*/.exec(line.slice(after))[0].length),from=Math.min(end,offset+body);
          blocks.push({kind:'heading',raw:title.value+line.slice(title.end,after),
            level:{section:1,subsection:2,subsubsection:3}[heading[1]],star:!!heading[2],from:base+offset,to:base+from});
          // LaTeX begins a body paragraph even when the author did not break
          // this source line. Preserve its exact range for Sync and clicks.
          if(body<line.length)append(line.slice(body),from,Math.min(end,next));
        }else if(md){
          flush();blocks.push({kind:'heading',raw:md[2],level:md[1].length,star:true,from:base+offset,to:base+lineEnd});
        }else append(line,offset,Math.min(end,next));
        offset=next;
      }flush();
    }
  }
  const token=/\\begin\{([^}]+)\}|\\\[|(?<!\\)\$\$|\\(includegraphics|bibliography|bibliographystyle)\b/g;let pos=0,m;
  while((m=token.exec(t))){if(m.index&&s[m.index-1]==='\\')continue;if(m[1]&&!structural.has(m[1]))continue;text(pos,m.index);let to,block;
    try{
      if(m[1]){
        const e=environment(t,m.index,t.length);to=e.to;let bodyStart=e.bodyStart,option='';
        let optionAt=bodyStart;while(optionAt<e.end&&/\s/.test(s[optionAt]))optionAt++;
        if(s[optionAt]==='['){const g=groupAt(s,optionAt,'[',']');option=g.value;bodyStart=g.end;}
        let spec='';if(e.env==='tabular'||e.env==='thebibliography'||/^(?:alignat\*?|alignedat)$/.test(e.env)){
          const g=groupAt(s,bodyStart);spec=g.value.trim();bodyStart=g.end;
          if(/^(?:alignat\*?|alignedat)$/.test(e.env)&&!/^[1-8]$/.test(spec))throw new Error('Instant alignat supports 1–8 equation pairs');
        }
        block={kind:mathNames.has(e.env)?'math':e.env.replace('*',''),env:e.env,raw:s.slice(bodyStart,e.end),spec,option,from:base+m.index,incomplete:e.incomplete};
        if(['figure','table'].includes(block.kind)){
          block.labels=[];block.captions=[];block.children=[];
          let body=stripCommand(block.raw,'label',(name,offset)=>block.labels.push({name,offset}),true);
          body=body.replace(/\\centering\b/g,m=>' '.repeat(m.length));
          const append=(a,b)=>{for(const child of scan(body.slice(a,b),{prepared:true,printPageBreaks,base:base+bodyStart+a,depth:depth+1}))block.children.push(child);};
          let start=0;
          for(const c of findFloatCaptions(body,groupAt)){
            append(start,c.from);block.captions.push({...c,index:block.children.length});start=c.to;
          }
          append(start,body.length);
        }
        if(['itemize','enumerate','description','thebibliography'].includes(block.kind)){
          const itemRe=block.kind==='thebibliography'?/^\\bibitem(?:\s*\[([^\]]*)\])?\s*\{([^}]+)\}/:/^\\item\b(?:\s*\[([^\]]*)\])?/;
          const itemSource=instantLex(block.raw).structure;
          const events=/\\(?:begin|end)\s*\{[^}]+\}|\\(?:bibitem(?:\s*\[[^\]]*\])?\s*\{[^}]+\}|item\b(?:\s*\[[^\]]*\])?)/g;let event,depthEnv=0,itemStart=0,current=null;
          block.items=[];
          while((event=events.exec(itemSource))){
            if(event[0].startsWith('\\begin')){depthEnv++;continue;}
            if(event[0].startsWith('\\end')){depthEnv--;continue;}
            if(depthEnv)continue;
            const item=itemRe.exec(block.raw.slice(event.index,events.lastIndex));if(!item)continue;
            if(current){current.children=scan(block.raw.slice(itemStart,event.index),{prepared:true,printPageBreaks,base:base+bodyStart+itemStart,depth:depth+1});block.items.push(current);}
            current={term:item[1]||'',explicitTerm:item[1]!==undefined,key:item[2],from:base+bodyStart+event.index};itemStart=events.lastIndex;
          }
          if(current){current.children=scan(block.raw.slice(itemStart),{prepared:true,printPageBreaks,base:base+bodyStart+itemStart,depth:depth+1});block.items.push(current);}
        }
      }else if(m[2]){
        let at=token.lastIndex,option='';if(s[at]==='['){const g=groupAt(s,at,'[',']');option=g.value;at=g.end;}const g=groupAt(s,at);to=g.end;block={kind:m[2],raw:g.value,option,from:base+m.index};
      }else{
        const close=m[0]==='$$'?'$$':'\\]';let end=t.indexOf(close,token.lastIndex);to=end<0?s.length:end+close.length;block={kind:'math',raw:s.slice(token.lastIndex,end<0?s.length:end),from:base+m.index,incomplete:end<0,env:''};
      }
    }catch(error){block={kind:'text',raw:s.slice(m.index),from:base+m.index,incomplete:true,error:error.message};to=s.length;}
    block.to=base+to;blocks.push(block);pos=to;token.lastIndex=to;
  }text(pos,s.length);return blocks;
}

export function parseBibtex(text){
  text=text.replace(/(?<!\\)%[^\n]*/g,m=>' '.repeat(m.length));
  const entries=[];const re=/@(\w+)\s*\{/g;let m;
  while((m=re.exec(text))){const entry=groupAt(text,re.lastIndex-1);re.lastIndex=entry.end;if(/^(comment|preamble|string)$/i.test(m[1]))continue;const comma=entry.value.indexOf(',');if(comma<0)continue;const key=entry.value.slice(0,comma).trim(),fields={};let pos=comma+1;
    while(pos<entry.value.length){const field=/^\s*,?\s*(\w+)\s*=\s*/.exec(entry.value.slice(pos));if(!field)break;pos+=field[0].length;let value;if(entry.value[pos]==='{'){const g=groupAt(entry.value,pos);value=g.value;pos=g.end;}else if(entry.value[pos]==='"'){let end=pos+1;while(end<entry.value.length&&(entry.value[end]!=='"'||entry.value[end-1]==='\\'))end++;value=entry.value.slice(pos+1,end);pos=end+1;}else{const end=entry.value.indexOf(',',pos);value=entry.value.slice(pos,end<0?entry.value.length:end).trim();pos=end<0?entry.value.length:end;}fields[field[1].toLowerCase()]=value;}
    if(key)entries.push({key,fields});
  }return entries;
}
