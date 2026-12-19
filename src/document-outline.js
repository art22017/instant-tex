// Reuse the editor's lexical index. It already resolves balanced groups and
// skips commented, verbatim, list-listing and \verb content at source offsets.
import {indexDocument} from './tex-completion-context.js';

const levels=new Map(['part','chapter','section','subsection','subsubsection','paragraph','subparagraph'].map((name,i)=>[name,i]));
const macroDeclarations=new Set(['newcommand','renewcommand','providecommand','DeclareRobustCommand','newenvironment','renewenvironment','def','gdef','edef','xdef']);
const MAX_ITEMS=1200;
function whitespace(source,pos){
  for(;;){
    while(pos<source.length && /\s/.test(source[pos]))pos++;
    if(source[pos]!=='%')return pos;
    const end=source.indexOf('\n',pos);if(end<0)return source.length;pos=end+1;
  }
}
function option(source,groups,at) {
  if(source[at]!=='[')return {at,short:''};
  let depth=1,i=at+1;
  for(;i<source.length&&i-at<8192;i++){
    const c=source[i];
    if(c==='\\'){i++;continue;}
    if(c==='%'){const e=source.indexOf('\n',i);if(e<0)return null;i=e;continue;}
    if(c==='{'&&groups.has(i)){i=groups.get(i);continue;}
    if(c==='[')depth++;
    if(c===']'&&!--depth)return {at:whitespace(source,i+1),short:source.slice(at+1,i)};
  }
  return null;
}
function title(raw){
  // Display only; never modify the source. Keep uncommon math commands legible
  // instead of pretending to typeset them or interpreting arbitrary macros.
  return raw.slice(0,2000)
    .replace(/(\\.)|%[^\r\n]*/g,(whole,escaped)=>escaped||'')
    .replace(/\\(?:text(?:bf|it|sf|tt|rm|sc)|emph|mathrm|mathbf|operatorname|mbox)\s*(?=\{)/g,'')
    .replace(/\\(?:label|index)\s*\{[^{}]*\}/g,'').replace(/\\texorpdfstring\s*\{[^{}]*\}\s*\{([^{}]*)\}/g,'$1')
    .replace(/\\([&%#_$])/g,'$1').replace(/(?<!\\)[{}$]/g,'').replace(/\\([{}])/g,'$1')
    .replace(/~/g,' ').replace(/\s+/g,' ').trim();
}

function declarationEnd(source,groups,word){
  let at=whitespace(source,word.to);
  if(['def','gdef','edef','xdef'].includes(word.name)){
    // \def\foo#1{...}; do not swallow the rest of a damaged file.
    const brace=source.indexOf('{',at);return brace>=at&&brace-at<256&&groups.has(brace)?groups.get(brace)+1:word.to;
  }
  if(source[at]==='{'&&groups.has(at))at=groups.get(at)+1;
  else if(source[at]==='\\'){
    const name=/\\(?:[A-Za-z@]+|[^\r\n])/y;name.lastIndex=at;if(!name.exec(source))return word.to;at=name.lastIndex;
  }else return word.to;
  at=whitespace(source,at);
  for(let i=0;i<2&&source[at]==='[';i++){const opt=option(source,groups,at);if(!opt)return word.to;at=opt.at;}
  const count=word.name.endsWith('environment')?2:1;
  for(let i=0;i<count;i++){if(!groups.has(at))return word.to;at=whitespace(source,groups.get(at)+1);}
  return at;
}

export function outlineFromIndex(index){
  const {source,groups,words,environments}=index;
  const start=environments.find(e=>e.name==='document'&&e.open)?.to??0;
  const end=environments.find(e=>e.name==='document'&&!e.open&&e.from>=start)?.from??source.length;
  const rows=[];const ancestors=[];let skip=start;let truncated=false;
  for(const word of words){
    if(word.from<skip)continue;if(word.from>=end)break;
    const name=word.name.replace(/\*$/,'');
    if(macroDeclarations.has(name)){skip=declarationEnd(source,groups,{...word,name});continue;}
    if(!levels.has(name))continue;
    const opt=option(source,groups,whitespace(source,word.to));if(!opt||!groups.has(opt.at))continue;
    const stop=groups.get(opt.at);
    const label=title(opt.short)||title(source.slice(opt.at+1,stop))||'Untitled heading';
    const rank=levels.get(name);
    while(ancestors.length&&ancestors.at(-1).rank>=rank)ancestors.pop();
    const row={from:word.from,titleTo:stop+1,kind:name,label,starred:word.name.endsWith('*'),level:ancestors.length+1,parent:ancestors.at(-1)?.from??null};
    if(rows.length===MAX_ITEMS){truncated=true;break;}
    rows.push(row);ancestors.push({rank,from:word.from});skip=stop+1;
  }
  return {rows,truncated};
}
export function documentOutline(source){return outlineFromIndex(indexDocument(source));}
