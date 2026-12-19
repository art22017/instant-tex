import test from 'node:test';
import assert from 'node:assert/strict';
import {Text} from '@codemirror/state';
import {DraftRenderer} from '../src/render.js';
import {identifyInstantToken,instantTokenLookup} from '../src/instant-diagnostics.js';
import {instantLex} from '../src/instant-lex.js';
import {unmatchedPreviewDiagnostics} from '../src/build-diagnostics.js';

test('marks only rejected tokens, excluding comments, escaped control symbols and verb literals',()=>{
 const source=[
   '\\documentclass{article}',
   '\\newcommand{\\pilotMacro}{x}',
   '\\begin{document}',
   'Literal \\verb|\\pilotMacro % \\section{not a section}|.',
   '\\begin{verbatim}',
   '\\pilotMacro % >',
   '\\end{verbatim}',
   'A left hand side. \\\\% \\pilotMacro',
   '',
   '\\[ x+\\undefinedPilotMacro \\]',
   '\\end{document}',
 ].join('\n');
 const r=new DraftRenderer().render(source);
 assert.equal(r.blocks.filter(b=>b.kind==='heading').length,0);
 assert.equal(r.issues.length,1);
 const issue=r.issues[0];assert.equal(issue.message,'Not rendered by Instant');
 assert.equal(issue.code,'instant-control');
 assert.equal(issue.site.from,source.indexOf('+\\undefinedPilotMacro')+1);
 assert.equal(source.slice(issue.site.from,issue.site.to),'\\undefinedPilotMacro');
 assert.ok(r.blocks.some(b=>b.kind==='verbatim'&&b.html.includes('\\pilotMacro % &gt;')));
 assert.ok(r.blocks.some(b=>b.html.includes('\\section{not a section}')));
});
test('retains a valid prior block after a scoped local edit, not after another document or a partial replacement',()=>{
 const renderer=new DraftRenderer(),good='Intro\n\n\\[r=x+1\\]\n\nEnding',bad=good.replace('x','\\custom');
 const before=renderer.render(good,{scope:'a'}).blocks[1];
 const after=renderer.render(bad,{scope:'a'}).blocks[1];
 assert.equal(after.retained,true);assert.equal(after.html,before.html);
 assert.equal(after.previewIssue.site.from,bad.indexOf('\\custom'));
 assert.equal(renderer.render(bad,{scope:'a'}).blocks[1].retained,true,'rerendering for native metadata alone must not drop retained content');
 const other=renderer.render(bad,{scope:'b'}).blocks[1];
 assert.equal(other.retained,false);assert.notEqual(other.html,before.html);
 const inserted=new DraftRenderer();inserted.render('Intro\n\nEnding');
 const next=inserted.render('Intro\n\n\\missing\n\nEnding');
 assert.equal(!!next.blocks[1].retained,false,'do not replace an inserted paragraph with the following paragraph');
 assert.match(next.blocks[1].html,/\\missing/);
});
test('ordinary makebox typesets current text, including nested formatting, in fixed non-executable dimensions',()=>{
 const r=new DraftRenderer(),source=String.raw`Subtract the \makebox [ 3em ] [ l ] {\textbf{quiet}} envelope.`;
 const out=r.render(source);
 assert.deepEqual(out.issues,[]);
 assert.match(out.blocks[0].html,/<span class="tex-inline-makebox" style="inline-size:3em;text-align:left"><strong>quiet<\/strong><\/span> envelope/);
 assert.deepEqual(r.renderForPrint(source).issues,[]);
 for(const [doc,style] of [
   [String.raw`\makebox{one}`,''],
   [String.raw`\makebox[.8 cm][r]{one}`,'inline-size:0.8cm;text-align:right'],
   [String.raw`\makebox[0pt]{one}`,'inline-size:0pt;text-align:center'],
 ]){
   const result=r.render(doc);assert.deepEqual(result.issues,[]);
   assert.ok(result.blocks[0].html.includes(style));
 }
 for(const input of [String.raw`\makebox[\width][r]{quiet}`,String.raw`\makebox[3em][" onclick="<script>]{quiet}`]){
   const result=r.render(input);assert.equal(result.issues.length,1);
   assert.equal(result.issues[0].detail,'formatting');
   assert.match(result.blocks[0].html,/quiet/);assert.doesNotMatch(result.blocks[0].html,/onclick|style=|<script>/);
 }
});
test('ordinary raisebox applies a bounded offset without an Instant diagnostic',()=>{
 const renderer=new DraftRenderer(),source=String.raw`Fit the \raisebox{.4ex}{\textbf{quiet}} term; test \raisebox{-0.5pt}{low}.`;
 const live=renderer.render(source);
 assert.deepEqual(live.issues,[]);
 assert.match(live.blocks[0].html,/<span class="tex-inline-raisebox" style="vertical-align:0\.4ex"><strong>quiet<\/strong><\/span>/);
 assert.match(live.blocks[0].html,/vertical-align:-0\.5pt/);
 assert.deepEqual(renderer.renderForPrint(source).issues,[]);
 for(const cmd of [String.raw`\raisebox{4ex}{quiet}`,String.raw`\raisebox{.2ex}[1ex][0ex]{quiet}`,String.raw`\raisebox{\depth}{quiet}`]){
   const out=renderer.render('Keep '+cmd+' now.');
   assert.equal(out.blocks[0].html,'<p>Keep quiet now.</p>');
   assert.equal(out.issues[0]?.detail,'formatting');
 }
});
test('unsupported inline layout keeps current prose, diagnostics and the exact source across cached moves',()=>{
 const before='Subtract the previous response before reading R.';
 const current=String.raw`Subtract the \framebox[3em][l]{quiet} exponential envelope and the \textbf{\framebox{fitted}} response.`;
 const renderer=new DraftRenderer();renderer.render(before);
 const out=renderer.render(current),block=out.blocks[0];
 assert.match(block.html,/<p>Subtract the quiet exponential envelope and the <strong>fitted<\/strong> response\.<\/p>/);
 assert.equal(!!block.stale,false);assert.equal(!!block.retained,false);
 assert.deepEqual(out.issues.map(i=>[i.command,i.detail,i.site.from]),[['\\framebox','formatting',current.indexOf('\\framebox')],['\\framebox','formatting',current.lastIndexOf('\\framebox')]]);
 assert.equal(block.previewIssues.length,2);
 const prefix='A more recent first paragraph.\n\n';
 const moved=renderer.render(prefix+current);
 assert.equal(moved.blocks[1].html,block.html,'identical paragraph uses cached markup');
 assert.deepEqual(moved.issues.map(i=>i.site.from),out.issues.map(i=>prefix.length+i.site.from),'cached offsets are not reused as absolute positions');
});
test('live-only fragment anchors target current markup without adding source/export semantics',()=>{
 const source=String.raw`Fit the \framebox{quiet} and \textbf{\framebox{fitted}} parts, not \unknown{<data>}.`;
 const renderer=new DraftRenderer({inlineIssueTargets:true});
 const result=renderer.render(source),html=result.blocks[0].html;
 assert.match(html,/<span data-instant-fragment="0">quiet<\/span>/);
 assert.match(html,/<strong><span data-instant-fragment="1">fitted<\/span><\/strong>/);
 assert.match(html,/data-instant-fragment="2"><code class="tex-inline-unrendered">\\unknown\{&lt;data&gt;\}<\/code><\/span>/);
 assert.doesNotMatch(html,/instant-fragment-missing|\[…\]|<button/,'no anonymous marker or duplicate UI in printable markup');
 assert.deepEqual(result.issues.map(issue=>issue.fragmentId),[0,1,2]);
 assert.deepEqual(renderer.renderForPrint(source).blocks.map(b=>b.html),new DraftRenderer().renderForPrint(source).blocks.map(b=>b.html));
 const clean=String.raw`Fit the \makebox{quiet} part.`;
 assert.equal(renderer.render(clean).blocks[0].html,new DraftRenderer().render(clean).blocks[0].html);
});
test('unrecognized complete or partial commands remain inert, local and escaped',()=>{
 const renderer=new DraftRenderer();
 for(const command of [String.raw`\maybe`,String.raw`\unknown{<iframe> \textbf{x}}`,String.raw`\makebox[3em][l]`,String.raw`\(\unknown{q}\)`]){
   const source=`New first text ${command} and latest end.`,out=renderer.render(source),block=out.blocks[0];
   assert.equal(out.issues.length,1,source);assert.equal(!!block.stale,false,source);
   assert.match(block.html,/New first text.*tex-inline-unrendered.*and latest end/);
   assert.doesNotMatch(block.html,/<iframe>|<strong>/);
   assert.equal(out.issues[0].site.from,source.indexOf(out.issues[0].command));
 }
});
test('a command rejected in exactly one of two same-word spans maps to that span, not a guess if ambiguous',()=>{
 const source='Same \\foo; then \\foo and more';
 const block={from:0,to:source.length};
 assert.equal(identifyInstantToken(source,block,{command:'\\foo',fragment:'then \\foo and',at:5}).from,source.lastIndexOf('\\foo'));
 assert.equal(identifyInstantToken(source,block,{command:'\\foo',fragment:'\\foo',at:0}),null);
 assert.equal(identifyInstantToken('A % \\foo', {from:0,to:8},{command:'\\foo',fragment:'\\foo',at:0}),null);
});
test('one block index preserves legacy results for exact, repeated, mirrored and inert source spans',()=>{
 const entries=[
   String.raw`First \foo{a} and then \foo{b}.`,
   String.raw`Mirror \foo{a} and Mirror \foo{a}.`,
   String.raw`Escaped slash \\foo and literal \verb|\foo{b}|.`,
   String.raw`A comment % \foo{c}`,
   String.raw`Another \bar{unique} and \fool{longer command}.`,
 ].join('\n');
 const prefix='ignored prefix\n';
 const source=prefix+entries+'\nignored suffix',block={from:prefix.length,to:prefix.length+entries.length};
 const lex=instantLex(entries,{words:true}),index=instantTokenLookup(source,block);
 const reference=token=>{
   // Before-perf path: filter the lexed controls, then count every matching
   // placement of the renderer's fragment (including deliberate ambiguity).
   const candidates=lex.controls.filter(word=>word.command===token.command);
   const exact=candidates.filter(word=>{
     const offset=word.from-token.at;
     return offset>=0&&lex.cooked.startsWith(token.fragment,offset);
   });
   const hit=exact.length===1?exact[0]:exact.length===0&&candidates.length===1?candidates[0]:null;
   return hit?{from:block.from+hit.from,to:block.from+hit.to,command:hit.command}:null;
 };
 for(const {from,to,command} of lex.controls){
   for(const left of [0,2,7,24,128]){
     for(const right of [0,3,10,26,128]){
       const start=Math.max(0,from-left),token={command,fragment:lex.cooked.slice(start,to+right),at:from-start};
       assert.deepEqual(index(token),reference(token),JSON.stringify(token));
     }
   }
 }
 assert.equal(index({command:'\\foo',fragment:String.raw`Mirror \foo{a}`,at:7}),null);
 assert.equal(index({command:'\\foo',fragment:String.raw`No matching \foo`,at:12}),null);
 assert.equal(index({command:'\\foo',fragment:String.raw`no command`,at:0}),null);
});
test('dense current prose reports every exact site and recovers after editing, even when cached and mirrored',()=>{
 const count=750,para=Array.from({length:count},()=>String.raw`one \framebox{current} phrase.`).join(' ');
 const source='Текст перед формулами.\n\n'+para+'\n\n'+para;
 const renderer=new DraftRenderer(),first=renderer.render(source,{scope:'a'});
 const sites=[...source.matchAll(/\\framebox/g)].map(match=>match.index);
 assert.equal(first.issues.length,count*2);
 assert.deepEqual(first.issues.map(issue=>issue.site.from),sites);
 assert.ok(first.blocks.every(block=>block.valid&&!block.stale));
 assert.equal(first.blocks[1].html,first.blocks[2].html);
 assert.equal(first.blocks[1].html.split('current').length-1,count);
 const clean=renderer.render(source.replaceAll(String.raw`\framebox{current}`,String.raw`\makebox[3em][l]{quiet}`),{scope:'a'});
 assert.ok(clean.blocks.every(block=>block.valid&&!block.stale));
 assert.equal(clean.issues.length,0);
 assert.match(clean.blocks[2].html,/tex-inline-makebox/);
 assert.doesNotMatch(clean.blocks[2].html,/current/);
});
test('only the proven same current token is a single cause, not another command on the same line',()=>{
 const doc=Text.of(['\\foo \\bar \\foo']);
 const foo={from:0,to:4,command:'\\foo'},second={from:10,to:14,command:'\\foo'},bar={from:5,to:9,command:'\\bar'};
 const live=[foo,second,bar].map(site=>({site,message:'Not rendered by Instant'}));
 const native=[{site:foo,severity:'error',primary:true,line:1,message:'Undefined control sequence'}];
 assert.deepEqual(unmatchedPreviewDiagnostics(live,native,doc,'compiler log').map(row=>row.site),[second,bar]);
});
