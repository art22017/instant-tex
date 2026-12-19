// Tectonic stages the active source as ./main.tex. A package, asset or other
// input may emit its own file:line; never navigate those to the active editor.
const MAX_ROWS = 160;
const MAX_OUTPUT = 128 * 1024;
const levelPrefix = /^(error|warning|fatal)(?:\s*\[[^\]]+\])?:\s*(.+)$/i;
// Tectonic repeats one causal error as two process-summary lines. They remain
// verbatim in Build output but should not become three separate problems.
const genericEngine=/^(?:something bad happened inside [^;]+; its output follows:?|the [A-Za-z0-9._-]+ engine had an unrecoverable error)[.!:]?$/i;
const wrapped = /^(?:TeX error|Error from TeX|Ошибка TeX):\s*(.+)$/i;
const location = /^(?:(?:((?:[A-Za-z]:)?[^\r\n]*?\.(?:tex|sty|cls|bib|bbl|aux|toc|ltx|def|fd|cfg|clo|bst|log|enc|tfm|map|eps|png|pdf|jpg|jpeg|svg))):([1-9]\d{0,6})(?::([1-9]\d{0,5}))?:\s*)(.+)$/i;
function entry(severity, text) {
  const match=location.exec(text);
  const file=match?.[1]??null, line=match?Number(match[2]):null, column=match?.[3]?Number(match[3]):null;
  const message=(match?match[4]:text).replace(/^!\s*/, '').trim().slice(0,1200);
  return {severity,file,line,column,message,primary:file==='main.tex'||file==='./main.tex'||file==='.\\main.tex'};
}
export function boundedOutput(value){
  const text=String(value??'').replace(/\x1B\[[0-?]*[ -\/]*[@-~]/g,'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g,'');
  return text.length<=MAX_OUTPUT?text:'[Earlier output omitted]\n'+text.slice(-MAX_OUTPUT);
}
// The native bridge may prefix its own summary before returning the compiler's
// original stderr. Show the real log once, while retaining unpaired failures
// (permissions, timeout, etc.) as-is.
export function compilerOutput(value){
  const text=boundedOutput(value);
  const split=text.indexOf('\n');
  if(split<0)return text;
  const summary=wrapped.exec(text.slice(0,split))?.[1];
  if(!summary)return text;
  const tail=text.slice(split+1);
  return tail.split(/\r?\n/).some(line=>levelPrefix.exec(line.trim())?.[2]===summary)?tail:text;
}
export function parseBuildDiagnostics(value,{failed=false}={}){
  const lines=boundedOutput(value).split(/\r?\n/),rows=[],seen=new Set();let truncated=false;
  const add=(level,text)=>{
    const row=entry(level,text);
    if(!row.message)return;
    const key=JSON.stringify(row);
    if(seen.has(key))return;
    if(rows.length>=MAX_ROWS){truncated=true;return;}
    seen.add(key);rows.push(row);
  };
  const messages=lines.map(raw=>levelPrefix.exec(raw.trim())).filter(Boolean);
  const errors=messages.filter(m=>m[1].toLowerCase()!=='warning');
  const meaningful=errors.filter(m=>!genericEngine.test(m[2]));
  for(const m of meaningful.length?meaningful:errors.slice(0,1))add('error',m[2]);
  for(const m of messages)if(m[1].toLowerCase()==='warning')add('warning',m[2]);
  // The host may reject before there is a log (missing engine, staging,
  // timeout). Surface the actual native error without fabricating a line.
  if(failed&&!rows.some(row=>row.severity==='error')){
    const first=lines.map(s=>s.trim()).find(s=>s&&!/^(?:note|warning):/i.test(s));
    if(first){
      const logical=wrapped.exec(first)?.[1]??first;
      if(rows.length>=MAX_ROWS){rows.pop();truncated=true;}
      add('error',logical);
    }else add('error','The compiler did not return an error message.');
  }
  return {rows,truncated};
}
// A closed tab must not be used to navigate a different revision. Refuse an
// out-of-range location rather than jumping to the last line as a guess.
export function positionForDiagnostic(doc,row){
  if(!doc||!row.primary||!Number.isInteger(row.line)||row.line<1||row.line>doc.lines)return null;
  const line=doc.line(row.line);
  if(row.column!=null&&(!Number.isInteger(row.column)||row.column<1||row.column>line.length+1))return null;
  return line.from+((row.column??1)-1);
}

// Only fold a live-preview issue into a full PDF error when Tectonic echoed
// the same command at the same actual source line, and that token occurs
// just once in the document. Related messages, e.g. references or independently
// broken instances of a repeated macro, are still shown under their own origin.
export const diagnosticSiteKey=site=>site?site.from+':'+site.to+':'+site.command:null;
export function unmatchedPreviewDiagnostics(preview,build,doc,output){
  if(!preview.length||!build.length)return preview;
  const verified=new Set(build.filter(row=>row.site).map(row=>diagnosticSiteKey(row.site)));
  preview=preview.filter(row=>!row.site||!verified.has(diagnosticSiteKey(row.site)));
  if(!preview.length||!output)return preview;
  const controlWords=str=>str.match(/\\[A-Za-z]+/g)??[];
  const eligible=new Map();
  for(const row of build){
    if(row.severity==='error'&&/^undefined control sequence\.?$/i.test(row.message)&&positionForDiagnostic(doc,row)!=null)eligible.set(row.line,doc.line(row.line));
  }
  if(!eligible.size)return preview;
  const candidates=new Map();
  for(const raw of output.split(/\r?\n/)){
    const context=raw.trim(),line=eligible.get(Number(/^l\.(\d+)\s/.exec(context)?.[1]));
    if(!line)continue;
    const token=controlWords(context).at(-1);
    // TeX places the offending token at the end of its first context line.
    if(token&&context.endsWith(token)&&controlWords(line.text).includes(token))candidates.set(token,line);
  }
  if(!candidates.size)return preview;
  const occurrences=new Map();
  for(const token of controlWords(doc.toString()))if(candidates.has(token))occurrences.set(token,1+(occurrences.get(token)||0));
  return preview.filter(row=>{
    const token=/^Undefined control sequence: (\\[A-Za-z]+)(?:\s|$)/i.exec(row.message)?.[1],line=candidates.get(token);
    return !(line&&occurrences.get(token)===1&&Number.isSafeInteger(row.pos)&&row.pos<=line.to);
  });
}

// Tectonic's causal error identifies the staged file and source line. Its
// transcript can also contain a literal source prefix ending at the bad token.
// Both must agree with the current source; never guess from a line number or
// a superficially similar error in a package.
export function attachNativeSourceSites(rows,doc,output){
  if(!rows.length||!doc||!output)return rows;
  const target=new Map();
  for(const row of rows){
    if(row.severity==='error'&&/^undefined control sequence\.?$/i.test(row.message)&&positionForDiagnostic(doc,row)!=null){
      target.set(row.line,doc.line(row.line));
    }
  }
  if(!target.size)return rows;
  const candidates=new Map();
  let contextAge=Infinity;
  for(const logLine of output.split(/\r?\n/)){
    const line=logLine.trim();
    if(line.startsWith('!')){
      contextAge=/^!+\s*Undefined control sequence\.?$/i.test(line)?0:Infinity;
      continue;
    }
    if(++contextAge>10)continue;
    const context=/^l\.(\d+)\s+(.+)$/.exec(line);
    if(!context)continue;
    const number=Number(context[1]),source=target.get(number);
    if(!source)continue;
    const echo=context[2],token=/(\\[A-Za-z]+)$/.exec(echo)?.[1];
    if(!token)continue;
    const sourceWords=/\\(?:[A-Za-z]+|[^ \t\r\n])|%/g;
    let match;
    while((match=sourceWords.exec(source.text))){
      if(match[0]==='%')break;
      if(match[0]!==token)continue;
      const prefix=source.text.slice(0,sourceWords.lastIndex).trimStart();
      if(prefix!==echo&&!(echo.startsWith('...')&&prefix.endsWith(echo.slice(3))))continue;
      const from=source.from+match.index,to=source.from+sourceWords.lastIndex;
      let spans=candidates.get(number);
      if(!spans){spans=new Map();candidates.set(number,spans);}
      spans.set(from,{from,to,command:token});
    }
  }
  return rows.map(row=>{
    const spans=candidates.get(row.line);
    return row.primary&&row.severity==='error'&&/^undefined control sequence\.?$/i.test(row.message)&&spans?.size===1
      ?{...row,site:spans.values().next().value}:row;
  });
}
