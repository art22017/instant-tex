import {indexDocument,completionContextAt,openEnvironments,rankSymbols,assetCandidates,isSuppressed} from './tex-completion-context.js';
import {snippet,acceptCompletion,completionStatus,startCompletion,closeCompletion} from '@codemirror/autocomplete';
import {Prec} from '@codemirror/state';
import {EditorView,ViewPlugin,keymap} from '@codemirror/view';

const entry=(name,template,detail)=>({name:'\\'+name,template,detail});
const env=(name,detail)=>entry(`begin{${name}}`,`\\begin{${name}}\n\t\${}\n\\end{${name}}`,detail);
export const builtins = [
  ...['itemize','enumerate','description','figure','table'].map(n=>env(n,'Formatting: '+n)),
  entry('begin{tabular}','\\begin{tabular}{${lc}}\n\t${} & ${} \\\\\n\\end{tabular}','Table'),
  entry('begin{thebibliography}','\\begin{thebibliography}{99}\n\\bibitem{${key}} ${Source}\n\\end{thebibliography}','References'),
  entry('includegraphics','\\includegraphics[width=0.8\\linewidth]{${image.png}}','Image'),
  entry('item','\\item ${}','List item'),
  ...['caption','label','ref','eqref','cite','bibliography','bibliographystyle','url'].map(n=>entry(n,`\\${n}{\${}}`,n)),
  entry('bibitem','\\bibitem{${key}} ${}','Source'),
  entry('multicolumn','\\multicolumn{${2}}{${c}}{${}}','Merge cells'),
  entry('hline','\\hline','Table rule'),

  entry('frac','\\frac{${}}{${}}','Fraction'),entry('dfrac','\\dfrac{${}}{${}}','Display-style fraction'),
  entry('tfrac','\\tfrac{${}}{${}}','Text-style fraction'),entry('sqrt','\\sqrt{${}}','Square root'),
  ...['binom','dbinom','tbinom','overset','underset','stackrel','textcolor'].map(n=>entry(n,`\\${n}{\${}}{\${}}`,n)),
  ...['cancel','bcancel','xcancel','boldsymbol','phantom','hphantom','vphantom','color'].map(n=>entry(n,`\\${n}{\${}}`,n)),
  entry('underbrace','\\underbrace{${}}_{${}}','Brace below expression'),entry('overbrace','\\overbrace{${}}^{${}}','Brace above expression'),
  entry('sqrt[n]','\\sqrt[${}]{${}}','Nth root'),entry('boxed','\\boxed{${}}','Boxed expression'),
  ...['text','textbf','textit','emph','underline','overline','vec','hat','bar','dot','ddot','mathbb','mathcal','mathrm','mathbf','mathit','operatorname','section','subsection','subsubsection'].map(n=>entry(n,`\\${n}{\${}}`,n)),
  ...['sum','prod','int','iint','oint'].map(n=>entry(n,`\\${n}_{\${}}^{\${}} \${}`,n)),
  entry('lim','\\lim_{${}} ${}','Limit'),
  entry('left','\\left( ${} \\right)','Auto-sized parentheses'),
  entry('usepackage','\\usepackage{${}}','Load package'),
  entry('documentclass','\\documentclass{${article}}','Document class'),
  entry('href','\\href{${url}}{${text}}','Hyperlink'),
  ...['title','author','date','chapter','paragraph','footnote','texttt','mathsf','widehat','widetilde','overrightarrow'].map(n=>entry(n,'\\'+n+'{${}}',n)),
  ...['maketitle','tableofcontents','noindent','newpage','therefore','because','subsetneq','supsetneq','oplus','otimes','circ','cdotp','ldotp','langle','rangle','lVert','rVert','longrightarrow','longleftarrow','Longrightarrow','Longleftrightarrow','varnothing','coth','tanh'].map(n=>entry(n,'\\'+n,n)),
  entry('left[','\\left[ ${} \\right]','Square brackets'),
  entry('left\\{','\\left\\{ ${} \\right\\}','Braces'),
  entry('[','\\[\n\t${}\n\\]','Display equation'),entry('(','\\(${}\\)','Inline equation'),
  ...['gather','gather*','align','align*','aligned','gathered','equation','equation*','cases','pmatrix','bmatrix','matrix','vmatrix','Vmatrix','split'].map(n=>env(n,'Environment '+n)),
  ...['gather','gather*','align','align*','aligned','gathered','equation','equation*','cases','pmatrix','bmatrix','matrix','vmatrix','Vmatrix','split'].map(n=>entry(`end{${n}}`,`\\end{${n}}`,'Close environment')),
  ...('alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega infty partial nabla forall exists nexists in notin ni subset subseteq supset supseteq emptyset cup cap setminus land lor neg implies iff to mapsto rightarrow leftarrow Rightarrow Leftarrow Leftrightarrow cdot dots ldots cdots vdots ddots times div pm mp le leq ge geq neq approx sim simeq equiv propto perpendicular perp parallel angle triangle square qed quad qquad sin cos tan cot arcsin arccos arctan sinh cosh log ln exp min max sup inf det gcd limsup liminf big Big bigg Bigg displaystyle textstyle').split(' ').map(n=>entry(n,'\\'+n,n))
];

function dictionaryEntry({name,template,detail}) { return {name,template,detail}; }
export function extractCommands(source) {
  return [...indexDocument(source).commands.values()].map(dictionaryEntry);
}

export class CommandDictionary {
  constructor(saved=[],persist=()=>{},now=()=>Date.now()){
    this.saved=new Map(saved.map(e=>[e.name,e]));this.persist=persist;this.now=now;this.stable=new Map();this.pendingCounts=new Map();
    this.lastSource=null;this.lastIndex=null;
  }
  index(source){
    if(this.lastSource!==source){this.lastSource=source;this.lastIndex=indexDocument(source);}
    return this.lastIndex;
  }
  options(source,ignoreFrom=-1){
    const merged=new Map(builtins.map(e=>[e.name,{...e,uses:this.saved.get(e.name)?.uses||0}]));
    for(const e of this.saved.values())if(!merged.has(e.name))merged.set(e.name,{...e,detail:'From dictionary'});
    for(const e of this.index(source).commands.values()){
      if(e.count===1&&e.from===ignoreFrom)continue; // don't learn the unfinished token under the cursor
      if(!merged.has(e.name)||e.count===Infinity)merged.set(e.name,{...dictionaryEntry(e),uses:this.saved.get(e.name)?.uses||this.pendingCounts.get(e.name)||0});
    }
    return [...merged.values()];
  }
  used(item){
    if(!this.saved.has(item.name)&&!builtins.some(e=>e.name===item.name)){this.pendingCounts.set(item.name,(this.pendingCounts.get(item.name)||0)+1);return;}
    const old=this.saved.get(item.name);this.saved.set(item.name,{...dictionaryEntry(item),uses:(old?.uses||0)+1});this.persist([...this.saved.values()]);
  }
  observe(source,valid){
    if(!valid){this.stable.clear();return;}
    const commands=this.index(source).commands;
    for(const name of this.stable.keys())if(!commands.has(name))this.stable.delete(name);
    let changed=false;
    for(const item of commands.values()){
      const prior=this.stable.get(item.name);
      if(!prior||prior.template!==item.template)this.stable.set(item.name,{template:item.template,since:this.now()});
      else if(this.now()-prior.since>=60000&&!this.saved.has(item.name)){
        this.saved.set(item.name,{...dictionaryEntry(item),uses:this.pendingCounts.get(item.name)||0});changed=true;
      }
    }
    if(changed)this.persist([...this.saved.values()]);
  }
}
function matchingPositions(name,query,offset,from=0){
  const positions=[];
  for(const c of query){const at=name.indexOf(c,from);if(at<0)return null;positions.push(at+offset,at+offset+1);from=at+1;}
  return positions;
}
export function rankedCommands(items,typed,{explicit=false}={}){
  const text=typed.replace(/^\\/,'');
  const wrapper=/^(begin|end)(?:\{([^}]*)(?:\})?)?$/.exec(text)||
    ('begin'.startsWith(text)&&text.length>=3?['','begin','']:'end'.startsWith(text)&&text.length>=2?['','end','']:null);
  const raw=wrapper?wrapper[2]||'':text,query=raw.toLowerCase();
  const candidates=[];
  for(const item of items){
    const environment=/^\\(begin|end)\{([^}]+)\}$/.exec(item.name);
    if(wrapper&&(!environment||environment[1]!==wrapper[1]))continue;
    const spelling=environment?environment[2]:item.name.slice(1);
    const name=spelling.toLowerCase(),offset=environment?(environment[1]==='begin'?7:5):1;
    const contiguous=name.indexOf(query);
    const matches=matchingPositions(name,query,offset,Math.max(0,contiguous));
    if(matches===null)continue;
    let tier=0,ambiguous=0;
    if(query){
      if(spelling===raw)tier=0;
      else if(name===query)tier=1;
      else if(spelling.startsWith(raw))tier=2;
      else if(name.startsWith(query))tier=3;
      else if(!environment&&contiguous>=0)tier=4;
      else{
        // Never suggest a random environment by two disconnected letters.
        if(environment)continue;
        tier=5;
        ambiguous=matches.at(-1)-matches[0]-query.length;
        if(!explicit&&(query.length<3||ambiguous>3))continue;
      }
    }
    const group=environment?(environment[1]==='end'?2:1):0;
    candidates.push({...item,matches,group,tier,ambiguous});
  }
  const shortStrong=query.length<3&&candidates.some(item=>item.tier<5);
  return candidates.filter(item=>!shortStrong||item.tier<5)
    .sort((a,b)=>a.tier-b.tier||a.group-b.group||a.ambiguous-b.ambiguous||(b.uses||0)-(a.uses||0)||a.name.localeCompare(b.name));
}
const knownEnvironments=new Set(builtins.flatMap(e=>/^\\begin\{([^}]+)\}$/.exec(e.name)?.slice(1)||[]));
const emptyAssets=()=>({});
const noSelection=state=>state.selection.main.empty && state.selection.ranges.length===1;
const inComposition=view=>!!(view?.composing||view?.compositionStarted);
const usable=view=>!inComposition(view) && !view.state.readOnly && noSelection(view.state);
const sectionNames={begin:'Open environment',end:'Close environment',label:'Document labels',citation:'Citations',image:'Document images',bibfile:'Bibliography'};
const sections=Object.fromEntries(Object.entries(sectionNames).map(([key,name])=>[key,{name}]));
function resultFor(target,options,section=target.kind,update){
  if(!options.length)return null;
  if(sections[section])for(const option of options)option.section=sections[section];
  return {from:target.from,to:target.to,options,filter:false,getMatch:c=>c.matches||[],update};
}
// A second letter inside the same argument shouldn't leave the previous choice
// onscreen awaiting another async query. Re-rank that small set synchronously;
// on a comma, brace, cursor movement or structural edit let CM ask from scratch.
function symbolResult(target,items){
  function build(from,to,query){
    const options=rankSymbols(items,query,target.already).map(item=>({
      label:item.key,detail:item.detail,type:target.kind==='image'||target.kind==='bibfile'?'text':'reference',matches:item.matches,
    }));
    return resultFor({...target,from,to},options,target.kind,(current,f,t,ctx)=>{
      if(ctx.pos<f||ctx.pos>t||!noSelection(ctx.state))return null;
      const next=ctx.state.doc.sliceString(f,ctx.pos);
      if(/[,\\%{}\r\n]/.test(next)||((target.kind==='label'||target.kind==='citation')&&/[\s#[\]]/.test(next)))return null;
      return build(f,t,next);
    });
  }
  return build(target.from,target.to,target.query);
}
const symbolicCommands = {
  frac:['Fraction','½'],dfrac:['Display fraction'],tfrac:['Text fraction'],sqrt:['Square root','√'],
  alpha:['Alpha','α'],beta:['Beta','β'],gamma:['Gamma','γ'],delta:['Delta','δ'],Delta:['Capital delta','Δ'],
  epsilon:['Epsilon','ϵ'],varepsilon:['Variant epsilon','ε'],theta:['Theta','θ'],lambda:['Lambda','λ'],
  mu:['Mu','μ'],pi:['Pi','π'],rho:['Rho','ρ'],sigma:['Sigma','σ'],tau:['Tau','τ'],phi:['Phi','ϕ'],
  varphi:['Variant phi','φ'],psi:['Psi','ψ'],omega:['Omega','ω'],Gamma:['Capital gamma','Γ'],Sigma:['Capital sigma','Σ'],
  infty:['Infinity','∞'],partial:['Partial derivative','∂'],nabla:['Nabla','∇'],
  forall:['For all','∀'],exists:['There exists','∃'],nexists:['Does not exist','∄'],
  in:['Element of','∈'],notin:['Not an element of','∉'],subset:['Proper subset','⊂'],subseteq:['Subset or equal','⊆'],
  emptyset:['Empty set','∅'],cup:['Union','∪'],cap:['Intersection','∩'],neg:['Logical negation','¬'],
  leftarrow:['Left arrow','←'],rightarrow:['Right arrow','→'],Leftarrow:['Double left arrow','⇐'],
  Rightarrow:['Double right arrow','⇒'],Leftrightarrow:['Double arrow, both ways','⇔'],
  implies:['Implies','⇒'],iff:['If and only if','⇔'],to:['Maps to','→'],mapsto:['Maps to','↦'],
  cdot:['Centered dot','⋅'],times:['Times','×'],div:['Division','÷'],pm:['Plus or minus','±'],mp:['Minus or plus','∓'],
  leq:['Less than or equal','≤'],geq:['Greater than or equal','≥'],neq:['Not equal','≠'],approx:['Approximately equal','≈'],
  sum:['Sum','∑'],prod:['Product','∏'],int:['Integral','∫'],iint:['Double integral','∬'],oint:['Contour integral','∮'],
  vec:['Vector accent','→'],angle:['Angle','∠'],parallel:['Parallel','∥'],perp:['Perpendicular','⊥'],
};
export const completionOptionAdditions=[{position:100,render(completion,_state,view){
  if(!completion.glyph)return null;
  const mark=view.dom.ownerDocument.createElement('span');mark.className='it-completion-glyph';
  mark.setAttribute('aria-hidden','true');mark.textContent=completion.glyph;return mark;
}}];
function commandOption(item,target,dictionary,index){
  const sample=symbolicCommands[item.name.slice(1)];
  return {
    label:item.name,detail:sample?.[0]??item.detail,glyph:sample?.[1],type:'keyword',matches:item.matches,
    apply(view,completion,from,to){
      const wrapper=/^\\(begin|end)\{([^}]+)\}$/.exec(item.name);
      let template=item.template;
      // If the command being corrected already has an argument, retain it
      // (and any user-written values) instead of inserting a second skeleton.
      const tail=view.state.doc.sliceString(to,Math.min(to+260,view.state.doc.length));
      const existingEnv=wrapper && target.kind!=='environment' && /^[ \t]*\{[A-Za-z0-9_:@.*-]*\}/.exec(tail);
      if(existingEnv){template=item.name;to+=existingEnv[0].length;}
      else if(wrapper && target.kind==='environment' && wrapper[1]==='begin'){
        // Expand a fresh \begin{…} pair, but don't duplicate an existing
        // body/closing tag when correcting a name in a real document.
        const hasExistingBody=index.environments.some(e=>!e.open&&e.from>=to&&(e.name===wrapper[2]||e.name===target.fullName));
        const hasInlineText=!!tail.split('\n',1)[0].trim();
        if(hasExistingBody||hasInlineText)template=item.name;
      }else if(!wrapper && /^[ \t]*[[{]/.test(tail)){
        template=/^\\[A-Za-z@]+\*?/.exec(item.name)?.[0]||item.name;
      }
      // After the final syntactic argument, Tab exits past its closing brace.
      if(template.includes('${')&&!template.endsWith('${}')&&!template.includes('${0}'))template+='${}';
      snippet(template.replace(/\\(?=[{}])/g,'\\\\'))(view,completion,from,to);
      dictionary.used(item);
    },
  };
}

export function completionSource(dictionary,getAssets=emptyAssets){
  const bibCache=new WeakMap();
  return ctx=>{
    if(!noSelection(ctx.state)||ctx.state.readOnly||inComposition(ctx.view))return null;
    const source=ctx.state.doc.toString(),index=dictionary.index(source);
    const target=completionContextAt(index,ctx.pos,ctx.explicit);
    if(!target)return null;
    const lineOf=pos=>ctx.state.doc.lineAt(pos).number;

    if(!['command','environment'].includes(target.kind)){
      const {kind,query,already,command}=target;
      // Fetch resources lazily on each request so active tabs never share
      // suggestions; label completion does not inspect attachments at all.
      const items=kind==='label'?new Map():assetCandidates(index,kind,command,getAssets(),bibCache);
      if(kind==='label'||kind==='citation'){
        const local=kind==='label'?index.labels:index.bibitems;
        for(const {key,from} of local.values()){
          items.set(key,{key,detail:(kind==='label'?'Label':'Source')+' · line '+lineOf(from)});
        }
      }
      return symbolResult(target,[...items.values()]);
    }

    const vocabulary=dictionary.options(source,target.from);
    const wrapper=target.kind==='environment'?target.wrapper:
      /^\\(?:en|end)$/.test(target.query)?'end':
      /^\\(?:beg|begi|begin)$/.test(target.query)?'begin':null;
    if(wrapper){
      const openings=wrapper==='end'?openEnvironments(index,target.from):[];
      const nearest=new Map();
      for(const open of openings)if(!nearest.has(open.name))nearest.set(open.name,open);
      const names=new Set([...nearest.keys(),...knownEnvironments,...index.declaredEnvs]);
      for(const event of index.environments)if(event.from!==target.from)names.add(event.name);
      const byName=new Map(vocabulary.map(item=>[item.name,item]));
      let ranked=rankSymbols([...names].map(key=>({key})),target.kind==='environment'?target.query:'');
      // The innermost matching open environment is the safe default. Exact
      // input is never displaced by an approximate match.
      const order=new Map([...nearest.keys()].map((key,i)=>[key,i]));
      ranked.sort((a,b)=>(a.score===0?0:1)-(b.score===0?0:1)||
        (order.get(a.key)??Infinity)-(order.get(b.key)??Infinity)||a.score-b.score);
      const options=ranked.map(({key,matches})=>{
        const name='\\'+wrapper+'{'+key+'}',fromOpen=nearest.get(key);
        const item=byName.get(name)||{
          name,template:wrapper==='begin'?name+'\n\t${}\n\\end{'+key+'}':name,
          detail:wrapper==='begin'?'Environment':'Close environment',
        };
        const offset=wrapper.length+2;
        return commandOption({...item,detail:fromOpen?(order.get(key)===0?'Current environment':'Parent environment')+' · line '+lineOf(fromOpen.from):item.detail,
          matches:matches.map(at=>at+offset)},target,dictionary,index);
      });
      return resultFor(target,options,wrapper);
    }
    return resultFor(target,rankedCommands(vocabulary,target.query,{explicit:ctx.explicit}).map(item=>commandOption(item,target,dictionary,index)));
  };
}
const matrixName=/^(?:[pbBvV]?matrix|smallmatrix|array)$/;
const tableName=/^(?:tabular\*?|tabularx|longtable)$/;
export function insideDisplay(source,pos,index=indexDocument(source)){
  if(isSuppressed(index,pos))return false;
  const stack=[];
  for(const mark of index.display){
    if(mark.to>pos)break;
    if(mark.toggle){if(stack.at(-1)===mark.name)stack.pop();else stack.push(mark.name);}
    else if(mark.open)stack.push(mark.name);
    else if(stack.at(-1)===mark.name)stack.pop();
  }
  return stack.length>0;
}
function environmentAtCursor(index,pos){
  if(isSuppressed(index,pos))return '';
  return openEnvironments(index,pos)[0]?.name||'';
}
export function insideMatrix(source,pos){return matrixName.test(environmentAtCursor(indexDocument(source),pos));}
export function insideTable(source,pos){return tableName.test(environmentAtCursor(indexDocument(source),pos));}

export function matrixColumnSpace(view){
  if(!usable(view))return false;
  const range=view.state.selection.main;
  if(!range.empty)return false;
  const source=view.state.doc.toString(),line=view.state.doc.lineAt(range.head),prefix=source.slice(line.from,range.head);
  if(!/[0-9]$/.test(prefix))return false;
  const container=environmentAtCursor(indexDocument(source),range.head);
  if(!matrixName.test(container)&&!tableName.test(container))return false;
  view.dispatch({changes:{from:range.head,insert:' & '},selection:{anchor:range.head+3},userEvent:'input.type'});
  return true;
}

export function smartEnter(view){
  if(!usable(view))return false;
  if(completionStatus(view.state)==='active'&&acceptCompletion(view))return true;
  const range=view.state.selection.main;
  if(!range.empty)return false;
  const source=view.state.doc.toString(),line=view.state.doc.lineAt(range.head);
  if(!insideDisplay(source,range.head))return false;
  const left=source.slice(line.from,range.head),indent=/^\s*/.exec(line.text)[0];
  const content=left.trim();
  const addBreak=content&&!/^\\(?:begin\{[^}]+\}|\[)$/.test(content)&&!content.endsWith('\\\\');
  const text=(addBreak?' \\\\':'')+'\n'+indent;
  view.dispatch({changes:{from:range.head,insert:text},selection:{anchor:range.head+text.length},userEvent:'input'});
  return true;
}

export function duplicatePreviousLine(view){
  if(!usable(view))return false;
  const range=view.state.selection.main;
  if(!range.empty)return false;
  const line=view.state.doc.lineAt(range.head),indent=/^[\t ]*/.exec(line.text)[0];
  if(line.text!==indent||line.number===1)return false;
  const previous=view.state.doc.line(line.number-1),previousIndent=/^[\t ]*/.exec(previous.text)[0];
  const next=(indent||previousIndent)+previous.text.slice(previousIndent.length);
  view.dispatch({changes:{from:line.from,to:line.to,insert:next},selection:{anchor:line.from+next.length},userEvent:'input'});
  return true;
}

// Tabs preserve the immutable CM state (including undo history). A popup and
// its selected row are transient: don't revive them when a view attaches to
// a saved state. Dispatch after the view is fully initialized, before paint.
const clearRestoredPopup=ViewPlugin.fromClass(class{
  constructor(view){
    if(completionStatus(view.state))queueMicrotask(()=>{
      if(!this.disposed&&!view.destroyed)closeCompletion(view);
    });
  }
  destroy(){this.disposed=true;}
});
const protectComposition=EditorView.domEventHandlers({
  compositionstart(_event,view){closeCompletion(view);return false;}, // let the OS own preedit and candidate keys
});
export const completionKeys=[protectComposition,clearRestoredPopup,Prec.highest(keymap.of([
  {key:'Ctrl-Space',run:startCompletion},{key:'Mod-Space',run:startCompletion},
  {key:'Space',run:matrixColumnSpace},
  {key:'Mod-d',run:duplicatePreviousLine},
  {key:'Tab',run:view=>usable(view)&&completionStatus(view.state)==='active'&&acceptCompletion(view)},
  {key:'Enter',run:smartEnter},{key:'Shift-Enter',run:view=>{if(inComposition(view)||view.state.readOnly||view.state.selection.ranges.length!==1)return false;const r=view.state.selection.main;view.dispatch({changes:{from:r.from,to:r.to,insert:'\n'},selection:{anchor:r.from+1}});return true;}}
]))];
