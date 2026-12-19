// Lexical completion support, not a TeX interpreter. Only the active buffer and
// assets explicitly attached to that tab are used; no filesystem, service, or model.
const lexeme = /\\[A-Za-z@]+\*?|\\[^\r\n]|\$\$?|[\\%{}]/g;
const environmentAt = /[ \t]*\{([A-Za-z][A-Za-z0-9_:@.*-]{0,127})\}/y;
const blank = /\s/y;
const simpleKey = /^[^\s\\%{},#[\]\x00-\x1f]{1,256}$/u;
const literalEnvs = new Set(['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted', 'comment']);
const labelRefs = new Set(['ref','eqref','pageref','autoref','nameref','vref','Vref','cref','Cref']);
const citations = new Set(['cite','citet','citep','citealp','citealt','citeauthor','citeyear','footcite','parencite','textcite','autocite','nocite']);
const multipleRefs = new Set(['cref','Cref']);
const displayEnvironment=/^(?:gather\*?|align\*?|flalign\*?|multline\*?|aligned|gathered|equation\*?|cases|[pbvBV]?matrix|smallmatrix|array|tabular\*?|tabularx|longtable|split)$/;
const declarations = new Set(['newcommand','renewcommand','providecommand','DeclareRobustCommand','DeclareMathOperator']);
const allowName = /^[^\x00-\x1f\\%{}#,]{1,255}$/u;
const ranks = new Intl.Collator('en', { numeric: true });

function skipSpace(text, pos) {
  blank.lastIndex = pos;
  while (blank.test(text)) pos = blank.lastIndex;
  return pos;
}

function addFirst(map, key, value) { if (!map.has(key)) map.set(key,value); }

// Matched TeX groups are available from the lexical pass. Optional brackets
// may contain braced LaTeX (including literal "]"), e.g. \cite[{p.~[2]}]{key}.
function skipOptional(source, pos, groups) {
  if (source[pos] !== '[') return pos;
  let depth=1;
  for (let at=pos+1,limit=Math.min(source.length,pos+4096); at<limit; at++) {
    const c=source[at];
    if (c==='\\') { at++; continue; }
    if (c==='{' && groups.has(at)) { at=groups.get(at); continue; }
    if (c==='%') { const nl=source.indexOf('\n',at); if(nl<0)return -1; at=nl; continue; }
    if (c==='[') depth++;
    if (c===']' && !--depth) return at+1;
  }
  return -1;
}

function argumentStart(source, pos, groups, optionCount) {
  pos=skipSpace(source,pos);
  while(optionCount-- > 0 && source[pos]==='[') {
    pos=skipOptional(source,pos,groups);
    if(pos<0)return -1;
    pos=skipSpace(source,pos);
  }
  return source[pos]==='{' ? pos : -1;
}

function upperBound(list, pos, getStart) {
  let lo=0,hi=list.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(getStart(list[mid])<=pos)lo=mid+1;else hi=mid;}
  return lo;
}

function envBodyLimit(source,name,from) {
  // In literal environments the end delimiter is on its own line.
  const close=/^[\t ]*\\end\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}/gm;
  close.lastIndex=from;
  let found;
  while((found=close.exec(source))){
    if(found[1]===name)return found.index+found[0].indexOf('\\end{');
  }
  return source.length;
}

function declaredCommand(source, word, groups) {
  const start=skipSpace(source,word.to), close=groups.get(start);
  const match=/\\([A-Za-z@]+)/y;
  match.lastIndex=source[start]==='{'?skipSpace(source,start+1):start;
  const found=match.exec(source);
  if(!found)return null;
  let at=match.lastIndex;
  if(source[start]==='{') { if(close===undefined || skipSpace(source,at)!==close)return null; at=close+1; }
  at=skipSpace(source,at);
  let arity=0, optional=false;
  if(word.name.replace(/\*$/,'')!=='DeclareMathOperator'){
    const count=/\[([0-9])\]/y;count.lastIndex=at;
    const m=count.exec(source);if(m){arity=Number(m[1]);at=skipSpace(source,count.lastIndex);optional=arity>0 && source[at]==='[';}
  }
  const name='\\'+found[1];
  return {name,template:name+'{${}}'.repeat(Math.max(0,arity-(optional?1:0))),detail:'Document command',from:word.from};
}

// One pass over control sequences/braces, then O(1) group lookups per word.
// Offsets are UTF-16, the same coordinate system as CodeMirror.
export function indexDocument(source) {
  const words=[],blocked=[],groups=new Map(),braces=[],environments=[],display=[],inlineDollars=[];
  const labels=new Map(),bibitems=new Map(),argumentsList=[],bibFiles=new Set(),commands=new Map(),declared=new Map(),declaredEnvs=new Set();
  let m;
  lexeme.lastIndex=0;
  while((m=lexeme.exec(source))){
    const token=m[0],from=m.index,to=lexeme.lastIndex;
    if(token==='$'){inlineDollars.push(from);continue;}
    if(token==='$$'){display.push({name:'$$',toggle:true,to});continue;}
    if(token==='\\['||token==='\\]')display.push({name:'[]',open:token==='\\[',to});
    if(token==='%'){
      const nl=source.indexOf('\n',to),end=nl<0?source.length:nl;
      blocked.push({from:to,through:end});lexeme.lastIndex=end;continue;
    }
    if(token==='{'){braces.push(from);continue;}
    if(token==='}'){if(braces.length)groups.set(braces.pop(),from);continue;}
    if(!/^\\[A-Za-z@]/.test(token) && !/^\\[()[\]]$/.test(token))continue;
    const name=token.slice(1);
    let env, envTo;
    if(name==='begin'||name==='end'){
      environmentAt.lastIndex=to;
      const en=environmentAt.exec(source);
      if(en){env=en[1];envTo=environmentAt.lastIndex;const event={name:env,open:name==='begin',from,to:envTo};environments.push(event);if(displayEnvironment.test(env))display.push(event);}
    }
    words.push({name,from,to,env,envTo});
    if(name==='verb'||name==='verb*'){
      const delim=source[to];
      if(delim && !/\s/.test(delim)){
        const nl=source.indexOf('\n',to+1),lineEnd=nl<0?source.length:nl,close=source.indexOf(delim,to+1);
        const end=close<0||close>=lineEnd?lineEnd:close;
        blocked.push({from:to+1,through:end});lexeme.lastIndex=end===close?end+1:end;
      }
    }else if(name==='begin' && env && literalEnvs.has(env)) {
      const end=envBodyLimit(source,env,envTo);
      if(end>=envTo)blocked.push({from:envTo,through:end});
      // No scanner may misread snippets inside a verbatim/comment body.
      lexeme.lastIndex=end;
    }
  }
  function remember(name,template,from) {
    const prev=commands.get(name);
    if(prev){prev.count++;if(template.length>prev.template.length)prev.template=template;}
    else commands.set(name,{name,template,from,count:1,detail:'From document'});
  }
  for(const word of words){
    const {name,from,to,env}=word,bare=name.replace(/\*$/,'');
    if(declarations.has(bare)){
      const declaration=declaredCommand(source,word,groups);
      if(declaration)declared.set(declaration.name,declaration);
    }
    if(bare==='newenvironment'||bare==='renewenvironment'){
      environmentAt.lastIndex=to;
      const match=environmentAt.exec(source);if(match)declaredEnvs.add(match[1]);
    }
    if(bare==='label'||bare==='bibitem'){
      const at=argumentStart(source,to,groups,bare==='bibitem'?1:0),end=groups.get(at);
      if(end!==undefined && end-at<=270){const key=source.slice(at+1,end).trim();if(simpleKey.test(key))addFirst(bare==='label'?labels:bibitems,key,{key,from});}
    }else{
      let kind, multiple=false, options=0;
      if(labelRefs.has(bare)){kind='label';multiple=multipleRefs.has(bare);}
      if(citations.has(bare)){kind='citation';multiple=true;options=2;}
      if(bare==='includegraphics'){kind='image';options=1;}
      if(bare==='bibliography'||bare==='addbibresource'){kind='bibfile';multiple=bare==='bibliography';options=1;}
      if(kind){
        const at=argumentStart(source,to,groups,options),end=groups.get(at);
        if(at>=0){
          argumentsList.push({from:at+1,through:end??source.length,kind,multiple,bare,closed:end!==undefined});
          if(kind==='bibfile'&&end!==undefined){
            for(const token of source.slice(at+1,end).split(',')){
              const file=token.trim();if(file && allowName.test(file))bibFiles.add(/\.bib$/i.test(file)?file:file+'.bib');
            }
          }
        }
      }
    }
    if(name==='end')continue;
    let command='\\'+name,template;
    if(name==='begin' && env) {
      command+='{' +env+ '}';template=command+'\n\t${}\n\\end{'+env+'}';
    }else{
      let at=to,arity=0;
      while(arity<8 && groups.has(at)){at=groups.get(at)+1;arity++;}
      template=command+'{${}}'.repeat(arity);
    }
    remember(command,template,from);
  }
  for(const [name,item] of declared)commands.set(name,{...item,count:Infinity});
  // A reference may contain another command in an optional note. Sort by the
  // actual start of its key, rather than the location of the backslash.
  argumentsList.sort((a,b)=>a.from-b.from);
  return {source,labels,bibitems,argumentsList,environments,display,inlineDollars,commands,declaredEnvs,blocked,bibFiles,words,groups};
}

export function isSuppressed(index,pos) {
  const span=index.blocked[upperBound(index.blocked,pos,s=>s.from)-1];
  return !!span && pos<=span.through;
}

function unescapedSlash(source,at) {
  let count=1;while(at>0&&source[--at]==='\\')count++;
  return count%2===1;
}

export function completionContextAt(index,pos,explicit=false) {
  const {source}=index;
  if(isSuppressed(index,pos))return null;
  const arg=index.argumentsList[upperBound(index.argumentsList,pos,s=>s.from)-1];
  if(arg && pos<=arg.through){
    const keys=arg.kind==='label'||arg.kind==='citation';
    const left=source.slice(arg.from,pos);
    if(!/[\\%{}]/.test(left) && (arg.multiple || !left.includes(','))){
      const offset=arg.multiple?left.lastIndexOf(',')+1:0;
      const first=arg.from+offset+(/^\s*/.exec(left.slice(offset))[0].length);
      if(first<=pos){
        let end=pos;
        const limit=arg.through;
        while(end<limit && !/[,\\%{}\r\n]/.test(source[end]) && (!keys||!/\s/.test(source[end])))end++;
        let from=first;
        const query=source.slice(from,pos);
        if(!keys||!/[\s#[\]]/.test(query)){
          // Preserve padding and (for multiple keys) both neighbours.
          while(end>pos && /\s/.test(source[end-1]))end--;
          let already=new Set();
          if(arg.multiple){
            const right=source.slice(end,arg.through).split(',').slice(1);
            already=new Set([...left.slice(0,offset).split(','),...right].map(s=>s.trim()).filter(Boolean));
          }
          return {kind:arg.kind,from,to:end,query,already,command:arg.bare};
        }
      }
    }
  }
  const start=source.lastIndexOf('\n',pos-1)+1,prefix=source.slice(start,pos);
  // After a completed environment's closing brace, this is plain text.
  const wrapper=/\\(begin|end)[ \t]*\{([A-Za-z0-9_:@.*-]*)$/.exec(prefix);
  if(wrapper && unescapedSlash(source,start+wrapper.index)){
    const rest=/^[A-Za-z0-9_:@.*-]*\}?/.exec(source.slice(pos))[0];
    return {kind:'environment',wrapper:wrapper[1],query:wrapper[2],from:start+wrapper.index,to:pos+rest.length,fullName:wrapper[2]+rest.replace(/\}$/,''),suffix:rest};
  }
  const match=/\\(?:[A-Za-z@]*\*?|[()[\]])$/.exec(prefix);
  if(match && unescapedSlash(source,start+match.index)){
    const remaining=/^\\[A-Za-z@]*$/.test(match[0])?/^[A-Za-z@]*\*?/.exec(source.slice(pos))[0]:'';
    return {kind:'command',query:match[0],from:start+match.index,to:pos+remaining.length};
  }
  if(explicit)return {kind:'command',query:'',from:pos,to:pos};
  return null;
}

export function openEnvironments(index,before) {
  const stack=[];
  for(const item of index.environments){
    if(item.to>before)break;
    if(item.open)stack.push(item);
    else if(stack.at(-1)?.name===item.name)stack.pop();
  }
  return stack.reverse();
}

// Only read BibTeX headers; quoted/braced values and comments are never
// offered as symbols. Keep syntax tolerance separate from TeX execution.
export function bibliographyKeys(text) {
  const keys=[],seen=new Set(),header=/@([A-Za-z]+)\s*([({])/y;
  for(let pos=0;pos<text.length;){
    if(text[pos]==='%'){const end=text.indexOf('\n',pos+1);pos=end<0?text.length:end;continue;}
    if(text[pos++]!=='@')continue;
    header.lastIndex=pos-1;const m=header.exec(text);if(!m)continue;
    pos=header.lastIndex;
    if(!/^(comment|preamble|string)$/i.test(m[1])){
      const key=/\s*([^\s\\%{},()#[\]]{1,256})\s*,/uy;
      key.lastIndex=pos;const k=key.exec(text);
      if(k && !seen.has(k[1])){keys.push(k[1]);seen.add(k[1]);}
    }
    let braces=m[2]==='{'?1:0,quoted=false;
    for(;pos<text.length;pos++){
      const c=text[pos];
      if(c==='\\'){pos++;continue;}
      if(c==='"' && braces===(m[2]==='{'?1:0))quoted=!quoted;
      if(c==='{')braces++;
      if(c==='}' && braces>0){braces--;if(m[2]==='{'&&!braces){pos++;break;}}
      if(c===')'&&m[2]==='('&&!braces&&!quoted){pos++;break;}
    }
  }
  return keys;
}

export function assetCandidates(index,kind,command,assets,cache) {
  const result=new Map();
  for(const [name,asset] of Object.entries(assets||{})){
    if(!asset || typeof asset!=='object'||!allowName.test(name)||name==='.'||name==='..')continue;
    if(kind==='image' && /^image\/(?:png|jpe?g|gif|webp)$/i.test(asset.mime||'')){
      result.set(name,{key:name,detail:'Attached image'});
    }
    if(asset.mime!=='application/x-bibtex')continue;
    if(kind==='bibfile') {
      const key=command==='bibliography'?name.replace(/\.bib$/i,''):name;
      result.set(key,{key,detail:'Attached bibliography'});
    }else if(kind==='citation'&&index.bibFiles.has(name)&&typeof asset.data==='string'){
      let saved=cache.get(asset);
      if(!saved||saved.data!==asset.data){saved={data:asset.data,keys:bibliographyKeys(asset.data)};cache.set(asset,saved);}
      for(const key of saved.keys)addFirst(result,key,{key,detail:name});
    }
  }
  return result;
}

export function rankSymbols(candidates,query,already=new Set()) {
  const q=query.toLocaleLowerCase();
  return [...candidates].filter(c=>!already.has(c.key)).map(c=>{
    const lower=c.key.toLocaleLowerCase(),at=lower.indexOf(q);
    if(at>=0)return {...c,score:at===0?(c.key===query?0:1):/[:._/\-\s]/.test(lower[at-1])?2:3,matches:q?[at,at+q.length]:[]};
    // A sparse subsequence also finds namespace abbreviations such as "em"
    // for "eq:mass", after exact/prefix/substring wins.
    const matches=[];let start=0;
    for(const ch of q){const at=lower.indexOf(ch,start);if(at<0)return null;matches.push(at,at+ch.length);start=at+ch.length;}
    return {...c,score:4,matches};
  }).filter(Boolean).sort((a,b)=>a.score-b.score||ranks.compare(a.key,b.key));
}
