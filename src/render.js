import katex from 'katex';
import {discoverInstantMacros,expandInstantMath,expandInstantTextAt} from './instant-macros.js';
import {scan,escapeHTML,groupAt,commandArgs,stripCommand,splitTop,parseBibtex} from './tex-structure.js';
import {instantLex,verbEnd} from './instant-lex.js';
import {listOptions,listMarker} from './instant-list.js';
import {previewUnsupported,instantTokenLookup,canRetainInstant,changeWindow} from './instant-diagnostics.js';
import {isInstantBox,readInstantBox,literalInlineEnd} from './instant-box.js';
import {texProseDashes} from './instant-prose.js';
export {escapeHTML};
export const parse=scan;

export const example = String.raw`\section{Непрерывность функции}

Проверим непрерывность в точке \(x_0 = 1\).
\[
\boxed{f(x)=x^2+2x,\qquad x_0=1}
\]

\subsection{01. По определению}

Пусть \(\varepsilon > 0\). Нужно подобрать \(\delta\), чтобы
\[
|x-1|<\delta \quad\Longrightarrow\quad |f(x)-f(1)|<\varepsilon.
\]

Разложим разность на множители:
\begin{align*}
|f(x)-f(1)| &= |x^2+2x-3| \\
&= |x-1|\,|x+3|.
\end{align*}

Если \(|x-1|<1\), то \(|x+3|<5\). Поэтому достаточно взять
\[
\boxed{\delta = \min\!\left(1,\frac{\varepsilon}{5}\right)}.
\]

\textbf{Ответ.} Функция непрерывна в точке \(x_0=1\).`;

function walk(blocks,fn){for(const b of blocks){fn(b);if(b.children)walk(b.children,fn);for(const item of b.items||[])walk(item.children,fn);}}
const anchor=key=>'tex-'+encodeURIComponent(key);
function tableRows(raw){
  const rows=[];
  const rule=/^\s*\\(hline|toprule|midrule|bottomrule)(?![A-Za-z])(?:\s*\[[^\]\r\n]{1,24}\])?/;
  const partial=/^\s*\\(?:cline|cmidrule)(?![A-Za-z])(?:\s*\[[^\]\r\n]{1,24}\])?(?:\s*\([lr]{1,2}\))?\s*\{\s*(\d{1,2})\s*-\s*(\d{1,2})\s*\}/;
  const spacing=/^\s*\\addlinespace(?![A-Za-z])(?:\s*\[[^\]\r\n]{1,24}\])?/;
  for(let chunk of splitTop(raw,'\\\\')){
    const lines=[];let gap=false,m,steps=0;
    while(++steps<=64){
      if((m=rule.exec(chunk)))lines.push({from:1,to:30,width:/toprule|bottomrule/.test(m[1])?2:1});
      else if((m=partial.exec(chunk))){
        const from=Number(m[1]),to=Number(m[2]);
        if(from<1||to<from||to>30)throw new Error('Invalid table rule span');
        lines.push({from,to,width:1});
      }else if((m=spacing.exec(chunk)))gap=true;
      else break;
      chunk=chunk.slice(m[0].length);
    }
    if(chunk.trim())rows.push({raw:chunk,top:lines,bottom:[],gap});
    else if(rows.length)rows.at(-1).bottom.push(...lines);
  }return rows;
}
function columnRules(spec){let index=0,depth=0;const borders=new Set();for(let i=0;i<spec.length;i++){if(spec[i]==='{'){depth++;continue;}if(spec[i]==='}'){depth--;continue;}if(depth)continue;if(spec[i]==='|')borders.add(index);else if(/[lcrpmb]/.test(spec[i]))index++;else if(spec[i]==='*'){const g=commandArgs(spec,i+1,2);for(let n=0;n<Number(g.args[0]);n++){for(const boundary of columnRules(g.args[1]))borders.add(index+boundary);index+=columns(g.args[1]).length;}i=g.end-1;}}return borders;}
function columns(spec){const cols=[];for(let i=0;i<spec.length;i++){if(/[lcr]/.test(spec[i]))cols.push({align:{l:'left',c:'center',r:'right'}[spec[i]]});else if(/[pmb]/.test(spec[i])&&spec[i+1]==='{'){const g=groupAt(spec,i+1);cols.push({align:'left',width:/^\d+(?:\.\d+)?(?:cm|mm|em|pt)$/.test(g.value)?g.value:''});i=g.end-1;}else if(spec[i]==='*'){const g=commandArgs(spec,i+1,2),n=Number(g.args[0]);if(!Number.isInteger(n)||n<1||n>30)throw new Error('Invalid table columns');for(let j=0;j<n;j++)cols.push(...columns(g.args[1]));i=g.end-1;}else if(!/[\s|]/.test(spec[i]))throw new Error(`Unsupported column: ${spec[i]}`);}if(!cols.length||cols.length>30)throw new Error('Tables must contain 1–30 columns');return cols;}

const captionNames={
  en:{figure:'Figure',table:'Table',references:'References'},
  ru:{figure:'Рисунок',table:'Таблица',references:'Список литературы'},
};
function captionLanguage(source){
  // Keep the live view consistent for Russian papers; defaults to English without babel.
  const preamble=String(source).split(/\\begin\s*\{document\}/,1)[0].replace(/(^|[^\\])%[^\n]*/g,'$1');
  const opts=/\\usepackage\s*\[([^\]]*)\]\s*\{babel\}/.exec(preamble)?.[1]?.split(',').map(s=>s.trim());
  const main=opts?.find(s=>s.startsWith('main='))?.slice(5)||opts?.filter(s=>s==='russian'||s==='english').at(-1);
  return main==='russian'?'ru':'en';
}
// A name accepted as new must not shadow a KaTeX operation. Use the pinned
// renderer's own parser to distinguish unknown controls from known commands
// which merely need arguments. No document parameters are evaluated here.
const builtinNames=new Map();
function existingMathCommand(name){
  if(isInstantBox(name))return true;
  if(builtinNames.has(name))return builtinNames.get(name);
  let yes=true;
  try{katex.renderToString(name,{throwOnError:true,strict:'ignore',trust:false,maxExpand:16,maxSize:10});}
  catch(error){yes=!String(error.message).startsWith('KaTeX parse error: Undefined control sequence: '+name);}
  if(builtinNames.size>=192)builtinNames.delete(builtinNames.keys().next().value);
  builtinNames.set(name,yes);return yes;
}
export class DraftRenderer{
  constructor({resolveImage=()=>null,getBibliography=()=>null,printPageBreaks=false,inlineIssueTargets=false}={}){this.cache=new Map();this.mathCache=new Map();this.bibCache=new Map();this.previous=[];this.previousSource='';this.previousScope=null;this.resolveImage=resolveImage;this.getBibliography=getBibliography;this.printPageBreaks=printPageBreaks;this.inlineIssueTargets=inlineIssueTargets;this.assetVersion=0;this.referenceVersion=0;this.referenceSignature='';}
  invalidateAssets(){this.assetVersion++;this.bibCache.clear();}
  formula(input,display){
    let tex;
    try{tex=expandInstantMath(input,this.instantMacros);}
    catch(error){
      if(error.instantMacro){
        const sites=instantLex(input,{words:true}).controls.filter(c=>c.command===error.instantMacro);
        if(sites.length===1)throw previewUnsupported(error.instantMacro,input,sites[0].from);
      }
      throw error;
    }
    const key=(display?'d:':'i:')+tex;let html=this.mathCache.get(key);
    if(html===undefined){
      try{html=katex.renderToString(tex,{displayMode:display,throwOnError:true,strict:'ignore',trust:false,output:'htmlAndMathml',maxExpand:500,maxSize:20});}
      catch(e){
        const command=/^KaTeX parse error: Undefined control sequence:\s*(\\[A-Za-z]+)/.exec(e.message)?.[1];
        if(command&&Number.isInteger(e.position)&&tex.slice(e.position,e.position+command.length)===command){
          if(tex===input)throw previewUnsupported(command,input,e.position);
          const sites=instantLex(input,{words:true}).controls.filter(c=>c.command===command);
          if(sites.length===1)throw previewUnsupported(command,input,sites[0].from);
        }
        throw e;
      }
      this.mathCache.set(key,html);
    }
    return html;
  }
  plan(blocks){
    const refs=new Map(),citations=new Map(),counts={figure:0,table:0},sections=[0,0,0];let lastNumber='';
    const remember=(key,number)=>{if(refs.has(key))throw new Error(`Duplicate label: ${key}`);refs.set(key,String(number));};
    const visit=(list,listPath=[])=>{for(const b of list){
      b.ids=[];
      if(b.kind==='heading'&&!b.star){sections[b.level-1]++;for(let i=b.level;i<3;i++)sections[i]=0;b.number=sections.slice(0,b.level).join('.');lastNumber=b.number;}
      if(b.kind==='math'){
        const rows=/^(align|gather|flalign)/.test(b.env)?splitTop(b.raw,'\\\\'):[b.raw];b.rows=[];
        for(let row of rows){if(!row.trim())continue;const ids=[];row=stripCommand(row,'label',v=>ids.push(v));let tag;row=stripCommand(row,'tag',v=>tag=v);row=row.replace(/\\(?:notag|nonumber)\b/g,'');const number=tag??'';for(const id of ids)if(number)remember(id,number);b.rows.push({tex:row.trim(),number,ids});if(number)lastNumber=number;}
        b.numbered=b.rows.some(r=>r.number);continue;
      }
      if(b.kind==='figure'||b.kind==='table'){
        const inherited=lastNumber;
        for(const c of b.captions)c.number=String(++counts[b.kind]);
        b.number=b.captions.at(-1)?.number??inherited;lastNumber=b.number;
        let ci=0,current=inherited;
        for(const label of b.labels){
          while(ci<b.captions.length&&b.captions[ci].from<=label.offset)current=b.captions[ci++].number;
          remember(label.name,current);b.ids.push(label.name);
        }
        visit(b.children,listPath);continue;
      }
      if(b.kind==='itemize'||b.kind==='enumerate'||b.kind==='description'){
        const ordered=b.kind==='enumerate',settings=listOptions(b.option||'',ordered);
        b.list=settings;let n=settings.start;
        for(const item of b.items){
          const index=ordered&&!item.explicitTerm?n++:null;
          const currentPath=index===null?listPath:listPath.concat(index);
          item.marker=index!==null&&settings.label?listMarker(index,settings.label):null;
          item.number=index!==null?(item.marker??currentPath.join('.')):'';
          lastNumber=item.number||lastNumber;visit(item.children,currentPath);
        }
        continue;
      }
      if(b.kind==='thebibliography'){for(const item of b.items){if(citations.has(item.key))throw new Error(`Duplicate citation: ${item.key}`);item.number=String(citations.size+1);citations.set(item.key,item.number);}continue;}
      if(b.kind==='bibliography'){
        b.entries=[];for(const name of b.raw.split(',').map(s=>s.trim())){const text=this.getBibliography(name.replace(/\.bib$/,'')+'.bib');if(text==null)throw new Error(`Bibliography ${name}.bib is not loaded. Import the .bib file.`);const filename=name.replace(/\.bib$/,'')+'.bib';let cached=this.bibCache.get(filename);if(!cached||cached.text!==text){cached={text,entries:parseBibtex(text)};this.bibCache.set(filename,cached);}b.entries.push(...cached.entries);}
        for(const entry of b.entries){if(citations.has(entry.key))throw new Error(`Duplicate citation: ${entry.key}`);entry.number=String(citations.size+1);citations.set(entry.key,entry.number);}continue;
      }
      // Labels in normal text inherit the preceding section, item or equation.
      if(b.kind!=='verbatim'&&b.raw.includes('\\label'))b.raw=stripCommand(b.raw,'label',id=>{remember(id,lastNumber);b.ids.push(id);});
    }};visit(blocks);return{refs,citations,signature:JSON.stringify([[...refs],[...citations]])};
  }
  inline(s,ctx,level=0,literal=false,origin={text:s,at:0}){
    if(level>30)throw new Error('Text nesting is too deep');let html='',pos=0;const re=/\\(?:\(|[a-zA-Z]+\*?|[%&#_$~{}\\])|(?<!\\)\$(?!\$)/g;let m;
    // The scanner already separated paragraphs. TeX source wrapping is
    // whitespace, not layout; only explicit breaks force a visible new line.
    const plain=text=>escapeHTML(literal?text:texProseDashes(text)).replace(/[\t\r\n ]+/g,' ').replace(/~/g,'&nbsp;');
    const localSource=text=>'<code class="tex-inline-unrendered">'+escapeHTML(text)+'</code>';
    const group=(arg,asLiteral=literal)=>this.inline(arg.value,ctx,level+1,asLiteral,
      origin&&{text:origin.text,at:origin.at+arg.end-1-arg.value.length});
    const defer=(command,at,detail,fragment=s,point=false)=>ctx.preview?.(origin&&fragment===s
      ?{command,fragment:origin.text,at:origin.at+at}:{command,fragment,at},detail,point&&origin!==null);
    const marked=(id,html)=>id==null?html:'<span data-instant-fragment="'+id+'">'+html+'</span>';
    while((m=re.exec(s))){html+=plain(s.slice(pos,m.index));const name=m[0];let end=re.lastIndex;
      if(name==='\\('||name==='$'){const close=name==='$'?'$':'\\)';end=s.indexOf(close,end);if(end<0)throw new Error('Equation is missing its closing delimiter: '+close);
        const content=s.slice(re.lastIndex,end);let math;
        try{math=this.formula(content,false);}
        catch(error){
          const token=error.previewToken;if(!token)throw error;
          defer(token.command,re.lastIndex+token.at,'source');
          math=localSource(s.slice(m.index,end+close.length));
        }
        end+=close.length;
        const punctuation=/^[.,;:!?…]+/.exec(s.slice(end))?.[0];
        if(punctuation){html+=`<span class="tex-math-punct">${math}${punctuation}</span>`;end+=punctuation.length;}
        else html+=math;
      }
      else if(isInstantBox(name)){
        let box;
        try{box=readInstantBox(s,end,name);}catch{}
        if(!box){
          defer(name,m.index,'source');end=literalInlineEnd(s,end);html+=localSource(s.slice(m.index,end));
        }else{
          end=box.body.end;
          if(!box.layout){const id=defer(name,m.index,'formatting',s,true);html+=marked(id,group(box.body));}
          else if(box.layout.lift)html+='<span class="tex-inline-raisebox" style="vertical-align:'+box.layout.lift+'">'+group(box.body)+'</span>';
          else {
            const style=box.layout.width?' style="inline-size:'+box.layout.width+';text-align:'+box.layout.align+'"':'';
            html+='<span class="tex-inline-makebox"'+style+'>'+group(box.body)+'</span>';
          }
        }
      }
      else if(this.instantMacros?.defs.has(name)){
        let expanded;
        try{expanded=expandInstantTextAt(s,m.index,name,this.instantMacros);}
        catch(error){if(error.code!=='instant-macro')throw error;}
        if(expanded){
          const call={...ctx,preview:(_,detail)=>defer(name,m.index,detail)};
          html+=this.inline(expanded.text,call,level+1,literal,null);end=expanded.to;
        }else{defer(name,m.index,'source');end=literalInlineEnd(s,end);html+=localSource(s.slice(m.index,end));}
      }
      else if(name==='\\verb'||name==='\\verb*'){
        const verb=verbEnd(s,end);
        if(!verb?.closed)throw new Error('Unclosed verbatim text');
        html+= '<code class="tex-verbatim-inline">'+escapeHTML(s.slice(end+1,verb.end-1))+'</code>';end=verb.end;
      }
      else if(/^\\[%&#_$~{}]$/.test(name))html+=escapeHTML(name[1]);
      else if(name==='\\\\'){html+='<br>';if(s[end]==='[')end=groupAt(s,end,'[',']').end;}
      else if(name==='\\newline'){html+='<br>';}
      else if(['\\centering','\\small','\\normalsize','\\noindent','\\par'].includes(name)){if(name==='\\par')html+='<br><br>';}
      else if(['\\newpage','\\clearpage','\\cleardoublepage','\\pagebreak','\\nopagebreak'].includes(name)){
        let forced=name!=='\\nopagebreak';const option=/^\s*\[(?:[0-4])\]/.exec(s.slice(end));
        if(option&&(name==='\\pagebreak'||name==='\\nopagebreak')){end+=option[0].length;forced=forced&&option[0].endsWith('[4]');}
        if(this.printPageBreaks&&forced)html+='<span class="tex-page-break" aria-hidden="true"></span>';
      }
      else if(name==='\\textwidth'||name==='\\linewidth'){defer(name,m.index,'source');html+=localSource(name);}
      else if(['\\textbf','\\textit','\\emph','\\underline','\\texttt','\\ref','\\eqref','\\cite','\\url','\\label'].includes(name)){
        let note=null;if(name==='\\cite'&&s[end]==='['){note=groupAt(s,end,'[',']');end=note.end;}
        const g=groupAt(s,end);end=g.end;
        if(name==='\\ref'||name==='\\eqref'){const n=ctx.refs.get(g.value);if(n===undefined)ctx.warn(`Undefined label: ${g.value}`);html+=`<a class="tex-reference" href="#${escapeHTML(anchor(g.value))}">${name==='\\eqref'?'(':''}${escapeHTML(n??'??')}${name==='\\eqref'?')':''}</a>`;}
        else if(name==='\\cite'){html+='['+g.value.split(',').map(k=>{k=k.trim();const n=ctx.citations.get(k);if(!n)ctx.warn(`Undefined citation: ${k}`);return `<a class="tex-reference" href="#${escapeHTML(anchor('bib:'+k))}">${escapeHTML(n??'?')}</a>`;}).join(', ')+(note?.value?', '+group(note):'')+']';}
        else if(name==='\\label'){}
        else if(name==='\\url'){html+=`<span class="tex-url">${escapeHTML(g.value)}</span>`;}
        else{const tag={'\\textbf':'strong','\\textit':'em','\\emph':'em','\\underline':'u','\\texttt':'code'}[name];html+=`<${tag}>${group(g,literal||name==='\\texttt')}</${tag}>`;}
      }else if(/^\\[A-Za-z]+\*?$/.test(name)){
        const id=defer(name.replace(/\*$/,''),m.index,'source',s,true);end=literalInlineEnd(s,end);
        html+=marked(id,localSource(s.slice(m.index,end)));
      }
      else throw new Error('Not rendered by Instant: '+name);
      pos=end;re.lastIndex=end;
    }return html+plain(s.slice(pos));
  }
  renderBlock(b,ctx){
    if(b.incomplete)throw new Error(b.error||'Unclosed block');const ids=(b.ids||[]).map(id=>`<span id="${escapeHTML(anchor(id))}"></span>`).join('');let html='';
    if(b.kind==='math'){
      const format=tex=>{
        if(/^(?:alignat\*?|alignedat)$/.test(b.env))return `\\begin{alignedat}{${b.spec}}${tex}\\end{alignedat}`;
        if(/^(align|flalign)/.test(b.env)||b.env==='aligned')return `\\begin{aligned}${tex}\\end{aligned}`;
        if(/^(gather|multline)/.test(b.env)||tex.includes('\\\\'))return `\\begin{gathered}${tex}\\end{gathered}`;
        return tex;
      };
      if(b.numbered)html=b.rows.map(row=>`<div class="tex-equation">${row.ids.map(id=>`<span class="tex-anchor" id="${escapeHTML(anchor(id))}"></span>`).join('')}<div>${this.formula(format(row.tex),true)}</div><span class="tex-equation-number">${row.number?'('+escapeHTML(row.number)+')':''}</span></div>`).join('');
      else html=b.rows.flatMap(r=>r.ids).map(id=>`<span id="${escapeHTML(anchor(id))}"></span>`).join('')+this.formula(format(b.rows.map(r=>r.tex).join('\\\\')),true);
    }else if(b.kind==='heading')html=`<h${b.level}>${b.number?escapeHTML(b.number)+' ':''}${this.inline(b.raw,ctx)}</h${b.level}>`;
    else if(b.kind==='text')html=b.raw.trim()?`<p>${this.inline(b.raw,ctx)}</p>`:'';
    else if(b.kind==='verbatim')html='<pre class="tex-verbatim"><code>'+escapeHTML(b.raw.replace(/^\r?\n/,''))+'</code></pre>';
    else if(b.kind==='bibliographystyle')html='';
    else if(b.kind==='includegraphics'){
      const url=this.resolveImage(b.raw);if(!url){const error=new Error(`Image not loaded: ${b.raw}`);error.code='asset';throw error;}
      if(!/^(blob:|data:image\/(?:png|jpeg|webp);base64,)/.test(url))throw new Error('Only locally imported images are allowed');
      let style='',match;const width=/(?:^|,)\s*width\s*=\s*([^,]+)/.exec(b.option||'')?.[1]?.trim();
      if(width){if((match=/^(\d*(?:\.\d+)?)\\(?:textwidth|linewidth)$/.exec(width)))style=`width:${Math.max(1,Math.min(100,Number(match[1]||1)*100))}%`;else if(/^\d+(?:\.\d+)?(?:cm|mm|pt|em|px)$/.test(width))style=`width:${width}`;else throw new Error('Use an image width such as width=0.8\\linewidth or width=8cm');}
      html=`<img class="tex-image" src="${escapeHTML(url)}" alt="${escapeHTML(b.raw)}" style="${style}" decoding="async">`;
    }else if(b.kind==='figure'||b.kind==='table'){
      const children=b.children.map(child=>this.renderBlock(child,ctx));
      // HTML permits one figcaption at either edge. A caption embedded among
      // other material stays readable in place; name the figure from its text.
      const first=b.captions[0],last=b.captions.at(-1),primary=first?.index===0?first:last?.index===children.length?last:null;
      const captionId=first?`it-${b.kind}-caption-${first.number}`:'';
      for(let i=b.captions.length-1;i>=0;i--){
        const c=b.captions[i],text=`${ctx.captions[b.kind]} ${c.number}. ${this.inline(c.text,ctx)}`;
        const caption=c===primary?`<figcaption>${text}</figcaption>`:`<p class="tex-float-caption"${!primary&&i===0?` id="${captionId}"`:''}>${text}</p>`;
        children.splice(c.index,0,caption);
      }
      html=`<figure class="tex-${b.kind}"${!primary&&b.captions.length?` aria-labelledby="${captionId}"`:''}>${children.join('')}</figure>`;
    }else if(b.kind==='tabular'){
      const cols=columns(b.spec),borders=columnRules(b.spec),rows=tableRows(b.raw);
      html='<div class="tex-table-scroll"><table class="tex-tabular"><tbody>'+rows.map(row=>{let col=0;return (row.gap?'<tr class="tex-table-space">':'<tr>')+splitTop(row.raw,'&').map(cell=>{
        let span=1,alignment;const multi=/^\s*\\multicolumn/.exec(cell);if(multi){const g=commandArgs(cell,multi[0].length,3);span=Number(g.args[0]);if(!Number.isInteger(span)||span<1||span>cols.length)throw new Error('Invalid multicolumn');alignment={l:'left',c:'center',r:'right'}[g.args[1].replace(/\|/g,'')];cell=g.args[2];}
        const start=col,spec=cols[col];if(!spec||col+span>cols.length)throw new Error('This row has more cells than columns');col+=span;
        let style=`text-align:${alignment||spec.align};${spec.width?'width:'+spec.width+';':''}`;
        if(borders.has(start))style+='border-left:1px solid currentColor;';if(borders.has(col))style+='border-right:1px solid currentColor;';
        for(const side of ['top','bottom']){const line=row[side].find(line=>start+1<=line.to&&col>=line.from);if(line)style+=`border-${side}:${line.width}px solid currentColor;`;}
        return `<td colspan="${span}" style="${style}">${this.inline(cell.trim(),ctx)}</td>`;
      }).join('')+'</tr>';}).join('')+'</tbody></table></div>';
    }else if(['enumerate','itemize','description'].includes(b.kind)){
      const tag=b.kind==='enumerate'?'ol':b.kind==='itemize'?'ul':'dl';
      if(b.list.ignored)ctx.warn('Instant uses default formatting for unsupported list options.');
      const listClass='tex-list'+(b.list.compact?' tex-list-compact':'');
      const start=tag==='ol'&&b.list.start!==1?' start="'+b.list.start+'"':'';
      html=`<${tag} class="${listClass}"${start}>`+b.items.map(item=>{
        const body=item.children.map(child=>this.renderBlock(child,ctx)).join('');
        if(b.kind==='description')return `<dt>${this.inline(item.term,ctx)}</dt><dd>${body}</dd>`;
        if(item.explicitTerm||item.marker!==null){
          const marker=item.explicitTerm?this.inline(item.term,ctx):escapeHTML(item.marker);
          return `<li class="tex-explicit-item" role="listitem"><span class="tex-item-label">${marker}</span><div>${body}</div></li>`;
        }
        return '<li>'+body+'</li>';
      }).join('')+`</${tag}>`;
    }else if(b.kind==='thebibliography'||b.kind==='bibliography'){
      const entries=b.kind==='thebibliography'?b.items:b.entries;html='<section class="tex-bibliography"><h2>'+ctx.captions.references+'</h2><ol>'+entries.map(entry=>{
        let body;if(b.kind==='thebibliography')body=entry.children.map(child=>this.renderBlock(child,ctx)).join('');else{const f=entry.fields;body=[f.author?.replace(/\s+and\s+/g,', '),f.title,f.journal||f.booktitle||f.publisher,f.year,f.doi?'DOI: '+f.doi:f.url].filter(Boolean).map(v=>this.inline(v.replace(/[{}]/g,''),ctx)).join('. ');}
        return `<li id="${escapeHTML(anchor('bib:'+entry.key))}" value="${entry.number}">${body}</li>`;
      }).join('')+'</ol></section>';
    }return ids+html;
  }
  renderForPrint(source){
    // Print markup has its own output and cache, never the live renderer's DOM or previous blocks.
    return new DraftRenderer({resolveImage:this.resolveImage,getBibliography:this.getBibliography,printPageBreaks:true}).render(source);
  }
  render(source,{scope=null}={}){
    if(scope!==this.previousScope){this.previous=[];this.previousSource='';this.previousScope=scope;}
    let changed=null;
    const started=performance.now();let blocks,plan;
    this.instantMacros=discoverInstantMacros(source,existingMathCommand,this.instantMacros);
    const issues=[...this.instantMacros.issues];
    try{blocks=scan(source,{printPageBreaks:this.printPageBreaks});plan=this.plan(blocks);}catch(error){return{blocks:this.previous,issues:[...issues,{from:0,message:error.message}],ms:performance.now()-started};}
    const language=captionLanguage(source);plan.captions=captionNames[language];plan.signature+=language+this.instantMacros.signature;
    if(plan.signature!==this.referenceSignature){this.referenceSignature=plan.signature;this.referenceVersion++;}
    const rendered=blocks.map((block,i)=>{
      const diagnostics=[],ctx={...plan,warn:message=>diagnostics.push({message}),
        preview:(token,detail,point)=>{
          const fragmentId=point&&this.inlineIssueTargets?diagnostics.length:null;
          diagnostics.push({token,detail,fragmentId});return fragmentId;
        }};
      const key=JSON.stringify([block,this.referenceVersion,this.assetVersion],(key,value)=>key==='from'||key==='to'||key==='entries'?undefined:value);let html,lookup;
      const report=({token,detail,message,code,fragmentId})=>token?{from:block.from,message:'Not rendered by Instant',command:token.command,
        ...(fragmentId!=null?{fragmentId}:{}),site:(lookup??=instantTokenLookup(source,block))(token),code:'instant-control',detail}:{from:block.from,message,code};
      try{
        const cached=this.cache.get(key);
        if(cached){html=cached.html;diagnostics.push(...cached.diagnostics);}
        else{html=this.renderBlock(block,ctx);this.cache.set(key,{html,diagnostics});}
        const findings=diagnostics.map(report);
        issues.push(...findings);
        const previewIssues=findings.filter(finding=>finding.command);
        return {...block,html,valid:true,previewIssue:previewIssues[0]??null,previewIssues};
      }
      catch(error){
        const old=this.previous[i],retained=canRetainInstant(old,block,changed??=changeWindow(this.previousSource,source));
        const html=retained?old.html:'<div class="unfinished">'+escapeHTML(block.raw||'Type an equation…')+'</div>';
        const token=error.previewToken;
        const issue=report({token,message:error.message.replace(/^KaTeX parse error: /,''),code:error.code});
        issues.push(issue);
        return {...block,html,valid:retained,stale:true,retained,previewIssue:token?issue:null};
      }
    });this.previous=rendered;this.previousSource=source;
    if(this.cache.size>600)this.cache=new Map([...this.cache].slice(-300));if(this.mathCache.size>1000)this.mathCache=new Map([...this.mathCache].slice(-600));
    return{blocks:rendered,issues,ms:performance.now()-started};
  }
}
