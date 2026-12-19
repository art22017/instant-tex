// A small declarative subset. This never evaluates a TeX preamble, loads a
// package, reads a file, or forwards a document's macro state to KaTeX.
import {instantLex,verbEnd} from './instant-lex.js';

const MAX_PREAMBLE=64*1024,MAX_DEFINITIONS=32,MAX_BODY=512,MAX_ARGS=3;
const MAX_INPUT=16*1024,MAX_OUTPUT=32*1024,MAX_DEPTH=10,MAX_STEPS=192;
const declarations=new Set(['\\newcommand','\\DeclareMathOperator','\\renewcommand','\\providecommand',
  '\\DeclareRobustCommand','\\def','\\edef','\\gdef','\\xdef','\\let']);
const word=/^\\[A-Za-z]+$/;
const macroName=/^\\[A-Za-z]{1,48}$/;
const proseNames=new Set('textbf textit emph underline texttt'.split(' ').map(n=>'\\'+n));
const mathNames=new Set(`frac dfrac tfrac cfrac sqrt binom dbinom tbinom
  mathbb mathcal mathfrak mathscr mathrm mathit mathsf mathbf mathtt boldsymbol
  text textrm textbf textit textsf texttt operatorname mathop mathord mathbin mathrel
  left right middle big Big bigg Bigg bigl Bigl biggl Biggl bigr Bigr biggr Biggr
  lvert rvert vert lVert rVert Vert langle rangle lbrace rbrace lceil rceil lfloor rfloor
  alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa varkappa lambda
  mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega
  Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
  sum prod coprod int iint iiint oint infty partial nabla lim min max inf sup
  sin cos tan cot arcsin arccos arctan sinh cosh tanh exp log ln det dim ker deg gcd
  cdot times div pm mp neq ne le leq ge geq approx sim simeq equiv propto
  in notin ni subset subseteq supset supseteq cup cap setminus emptyset varnothing
  forall exists neg land lor wedge vee oplus otimes ast star circ bullet diamond
  dots ldots cdots vdots ddots to mapsto leftarrow rightarrow leftrightarrow
  Leftarrow Rightarrow Leftrightarrow longrightarrow Longrightarrow
  xleftarrow xrightarrow overset underset stackrel overline underline widehat widetilde
  hat bar vec dot ddot tilde overbrace underbrace boxed cancel
  limits nolimits phantom vphantom hphantom quad qquad thinspace enspace
  displaystyle textstyle scriptstyle scriptscriptstyle`.split(/\s+/).filter(Boolean).map(n=>'\\'+n));
const textSymbols=new Set(['\\%','\\#','\\&','\\_','\\$','\\{','\\}','\\~','\\ ']);
const mathSymbols=new Set([...textSymbols,'\\,','\\:','\\;','\\!','\\|']);
// Simple unstarred forms documented by the physics package. These literals
// are implemented locally, not imported from the user's TeX packages.
const physicsPresets=new Map([
  ['\\abs',{arity:1,body:'\\left\\lvert #1\\right\\rvert'}],
  ['\\norm',{arity:1,body:'\\left\\lVert #1\\right\\rVert'}],
  ['\\dv',{arity:2,strictPair:true,body:String.raw`\frac{\mathrm{d}#1}{\mathrm{d}#2}`}],
  ['\\pdv',{arity:2,strictPair:true,body:String.raw`\frac{\partial #1}{\partial #2}`}],
]);
const parameter=/^#[1-3]$/;
const whites=/^\s+$/;
const empty=()=>({defs:new Map(),issues:[],signature:'',pattern:null});

function parts(text){
  const output=[],pattern=/\\(?:[A-Za-z]+|[^\r\n])|#(?:\d)?|[{}]|\s+|[^\\#{}\s]+|[\s\S]/g;let m;
  while((m=pattern.exec(text))){
    if(m[0]==='\\verb'){
      const delim=pattern.lastIndex+(text[pattern.lastIndex]==='*'?1:0),end=verbEnd(text,delim);
      if(end){output.push(text.slice(m.index,end.end));pattern.lastIndex=end.end;continue;}
    }
    output.push(m[0]);
  }
  return output;
}
function join(parts){
  let out='',control=false;
  for(const token of parts){if(control&&/^[A-Za-z]/.test(token))out+=' ';out+=token;control=word.test(token);}
  return out;
}
function skip(s,i){while(i<s.length&&/\s/.test(s[i]))i++;return i;}
function boundedGroup(s,from,open='{',close='}',bound=MAX_BODY+2){
  if(s[from]!==open)return null;
  let depth=1,curly=0;
  for(let i=from+1;i<s.length&&i-from<bound;i++){
    const c=s[i];
    if(c==='\\'){i++;continue;}
    if(open==='['){
      if(c==='{'){curly++;continue;}
      if(c==='}'&&curly){curly--;continue;}
      if(curly)continue;
    }
    if(c===open)depth++;
    if(c===close&&!--depth)return {value:s.slice(from+1,i),end:i+1};
  }
  return null;
}
function nameAt(s,i){
  const group=boundedGroup(s,i,'{','}',58);
  if(group){
    const value=group.value.trim(),from=i+1+group.value.indexOf(value);
    return macroName.test(value)?{value,from,to:from+value.length,end:group.end}:null;
  }
  const re=/\\[A-Za-z]+/y;re.lastIndex=i;
  const m=re.exec(s);
  return m&&macroName.test(m[0])?{value:m[0],from:i,to:re.lastIndex,end:re.lastIndex}:null;
}
function warning(from,to,command,why){
  return {from,code:'instant-macro-definition',message:'Instant skipped this definition: '+why,
    command,site:{from,to,command}};
}
function limitError(why){const error=new Error('Instant macro: '+why);error.code='instant-macro';return error;}

export function discoverInstantMacros(source,isBuiltin=()=>false,previous=null){
  if(previous?.prefix&&source.startsWith(previous.prefix))return previous;
  const sig=empty();
  if(!/\\(?:newcommand|DeclareMathOperator|renewcommand|providecommand|DeclareRobustCommand|def|gdef|xdef|edef|let)\b/.test(source)&&!source.includes('physics'))return sig;
  const lex=instantLex(source.slice(0,MAX_PREAMBLE),{words:true});
  const marker=lex.controls.find(c=>c.command==='\\begin'&&/^\s*\{document\}/.test(lex.structure.slice(c.to,c.to+32)));
  if(!marker)return sig; // A declaration in a fragment or the body is not evaluated.
  const ending=/^\s*\{document\}/.exec(lex.structure.slice(marker.to,marker.to+32))[0];
  sig.prefix=source.slice(0,marker.to+ending.length);
  const text=lex.structure.slice(0,marker.from);
  const control=/\\(?:[A-Za-z]+|[^\r\n])|[{}]/g,found=new Map(),disabled=new Set();
  let depth=0,condition=0,scope=[],physics=false,overLimit=false;let m,count=0;
  while((m=control.exec(text))){
    const op=m[0],pos=m.index;
    if(op==='{'){depth++;continue;}
    if(op==='}'){depth=Math.max(0,depth-1);continue;}
    if(depth===0){
      if(op==='\\newif'){
        const target=nameAt(text,skip(text,control.lastIndex));
        if(target)control.lastIndex=target.end;
        continue;
      }
      if(/^\\if[A-Za-z]*$/.test(op)&&op!=='\\iff'){condition++;continue;}
      if(op==='\\fi'){condition=Math.max(0,condition-1);continue;}
      if(op==='\\begingroup'||op==='\\bgroup'){scope.push(op);continue;}
      if(op==='\\endgroup'||op==='\\egroup'){scope.pop();continue;}
    }
    if(!depth&&!condition&&!scope.length&&(op==='\\usepackage'||op==='\\RequirePackage')){
      let at=skip(text,control.lastIndex);const option=boundedGroup(text,at,'[',']');
      if(option)at=skip(text,option.end);
      const pkgs=boundedGroup(text,at);
      if(pkgs){
        if(!option?.value.trim()&&pkgs.value.split(',').some(name=>name.trim()==='physics'))physics=true;
        control.lastIndex=pkgs.end;
      }
      continue;
    }
    if(!declarations.has(op))continue;
    if(++count>MAX_DEFINITIONS){
      // A later reassignment could change any earlier name; fail closed.
      sig.issues.push(warning(pos,control.lastIndex,op,'too many preamble definitions'));
      overLimit=true;found.clear();break;
    }
    const opEnd=control.lastIndex,star=text[opEnd]==='*',name=nameAt(text,skip(text,opEnd+(star?1:0)));
    const from=name?.from??pos,to=name?.to??opEnd,command=name?.value??op;
    const reject=why=>{sig.issues.push(warning(from,to,command,why));if(name)disabled.add(name.value);};
    if(!name){reject('expected a simple control sequence');continue;}
    let cur=skip(text,name.end),arity=0,bad='';
    if(text[cur]==='['){
      const params=boundedGroup(text,cur,'[',']');
      if(!params){reject('expected a closed argument count');continue;}
      if(!/^[0-3]$/.test(params.value.trim()))bad='supports zero to three required arguments';
      else arity=Number(params.value.trim());
      cur=skip(text,params.end);
      if(text[cur]==='['){
        const defaultArg=boundedGroup(text,cur,'[',']');
        if(!defaultArg){reject('optional arguments are not supported');continue;}
        bad='optional arguments are not supported';cur=skip(text,defaultArg.end);
      }
    }
    const body=boundedGroup(text,cur);
    // Consume a raw definition's name, never mistake it for another declaration.
    control.lastIndex=body?.end??name.end;
    if(op!=='\\newcommand'&&op!=='\\DeclareMathOperator'){
      // An unsupported dynamic declaration is reported where used. If it
      // changes a previously accepted helper, disable that helper as well.
      if(found.has(command))reject('this command is redefined dynamically');
      else disabled.add(command);
      continue;
    }
    if(depth||condition||scope.length){reject('nested or conditional definitions are not evaluated');continue;}
    if(bad){reject(bad);continue;}
    if(!body){reject('expected a balanced replacement of at most '+MAX_BODY+' characters');continue;}
    // The pinned KaTeX build includes wiki/statmath aliases that are not
    // base LaTeX commands. An explicit local declaration can define them.
    const extraAlias=['\\Reals','\\reals','\\Complex','\\cnums','\\natnums'].includes(command)||
      (op==='\\DeclareMathOperator'&&['\\argmin','\\argmax'].includes(command));
    if(found.has(command)||disabled.has(command)||(isBuiltin(command)&&!extraAlias)){reject('redefining existing commands is not supported');continue;}
    let replacement=body.value.trim();
    if(op==='\\DeclareMathOperator'){
      if(arity||!/^([\p{L}\p{N} -]|\\[,;:! ]){1,48}$/u.test(replacement)){reject('expected a short operator name');continue;}
      replacement='\\operatorname'+(star?'*':'')+'{'+replacement+'}';
    }
    const tokens=parts(replacement),dependencies=new Set();let textSafe=true,verified=true;
    for(const t of tokens){
      if(t[0]==='#'){
        if(!parameter.test(t)||Number(t[1])>arity){verified=false;break;}
      }else if(t[0]==='\\'){
        if(!textSymbols.has(t)&&!proseNames.has(t))textSafe=false;
        if(!mathSymbols.has(t)&&!mathNames.has(t)&&!proseNames.has(t)){
          if(macroName.test(t))dependencies.add(t);
          else{verified=false;break;}
        }
      }else if(t.includes('$')||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(t)){verified=false;break;}
    }
    if(!verified){reject('contains tokens outside the literal text and math subset');continue;}
    found.set(command,{arity,tokens,textSafe,dependencies,from,to});
  }
  if(physics&&!overLimit)for(const [name,preset] of physicsPresets){
    if(disabled.has(name))continue;
    const d=found.get(name);
    if(d)sig.issues.push(warning(d.from,d.to,name,'already supplied by physics'));
    found.set(name,{arity:preset.arity,strictPair:preset.strictPair,tokens:parts(preset.body),textSafe:false,dependencies:new Set()});
  }
  const visit=(name,chain=[])=>{
    if(disabled.has(name))return null;
    const d=found.get(name);
    if(!d||chain.includes(name)||chain.length>=MAX_DEPTH)return null;
    if(d.checked)return d;
    let valid=true;
    for(const dep of d.dependencies){
      const entry=visit(dep,[...chain,name]);
      if(!entry){valid=false;break;}
      d.textSafe&&=entry.textSafe;
    }
    if(!valid){disabled.add(name);sig.issues.push(warning(d.from,d.to,name,'unsupported, unresolved, or recursive expansion'));return null;}
    d.checked=true;return d;
  };
  for(const name of found.keys()){const d=visit(name);if(d)sig.defs.set(name,d);}
  const names=[...sig.defs.keys()];
  sig.signature=JSON.stringify(names.map(name=>{const d=sig.defs.get(name);return [name,d.arity,d.tokens,d.textSafe,!!d.strictPair];}));
  sig.pattern=names.length?new RegExp('\\\\(?:'+names.map(x=>x.slice(1)).join('|')+')(?![A-Za-z])'):null;
  return sig;
}

function readInvocation(tokens,index,def,budget){
  let at=index+1;const args=[];
  while(whites.test(tokens[at]??''))at++;
  for(let arg=0;arg<def.arity;arg++){
    while(whites.test(tokens[at]??''))at++;
    if(tokens[at++]!=='{')throw limitError('use braces around required arguments');
    let depth=1,start=at;
    for(;at<tokens.length;at++){
      const token=tokens[at];if(token==='{')depth++;
      if(token==='}'&&!--depth)break;
      if(depth>32||at-start>MAX_INPUT)throw limitError('argument is too large');
    }
    if(depth)throw limitError('a required argument is unclosed');
    args.push(tokens.slice(start,at++));
  }
  if(def.strictPair){
    let rest=at;while(whites.test(tokens[rest]??''))rest++;
    if(tokens[rest]==='{')throw limitError('this derivative supports exactly two braced arguments');
  }
  const replacement=[];
  for(const token of def.tokens){
    const values=parameter.test(token)?args[Number(token[1])-1]:[token];
    for(const value of values){
      if((budget.chars-=value.length+1)<0)throw limitError('expanded expression is too large');
      replacement.push(value);
    }
  }
  return {next:at,replacement};
}
function expand(tokens,plan,mode,budget,depth){
  if(depth>MAX_DEPTH)throw limitError('expansion is nested too deeply');
  const output=[];
  for(let i=0;i<tokens.length;i++){
    const token=tokens[i],d=plan.defs.get(token);
    if(d){
      try{
        if(mode==='text'&&!d.textSafe)throw limitError('this command is supported only in math');
        if(--budget.steps<0)throw limitError('too many expansions');
        const {next,replacement}=readInvocation(tokens,i,d,budget);
        output.push(...expand(replacement,plan,mode,budget,depth+1));i=next-1;
      }catch(error){if(error.code==='instant-macro')error.instantMacro??=token;throw error;}
    }else{
      if((budget.chars-=token.length+1)<0)throw limitError('expanded expression is too large');
      output.push(token);
    }
  }
  return output;
}
const newBudget=()=>({chars:MAX_OUTPUT,steps:MAX_STEPS});

export function expandInstantMath(input,plan){
  if(!plan?.pattern?.test(input))return input;
  if(input.length>MAX_INPUT)throw limitError('formula is too large for custom commands');
  return join(expand(parts(input),plan,'math',newBudget(),0));
}

export function expandInstantTextAt(source,from,name,plan){
  const d=plan?.defs.get(name);if(!d)return null;
  if(!d.textSafe)throw limitError('this command is supported only in math');
  const tokens=parts(source.slice(from,from+MAX_INPUT));
  const budget=newBudget();
  const {next,replacement}=readInvocation(tokens,0,d,budget);
  let length=0;for(let i=0;i<next;i++)length+=tokens[i].length;
  // A following empty argument group deliberately terminates a control word.
  if(source.slice(from+length,from+length+2)==='{}')length+=2;
  return {text:join(expand(replacement,plan,'text',budget,1)),to:from+length};
}
