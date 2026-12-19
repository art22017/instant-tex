import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {templates,completeArticle,documentTemplate,startPosition} from '../src/template.js';
import {DraftRenderer,example} from '../src/render.js';
const repo=dirname(dirname(fileURLToPath(import.meta.url)));
const base=process.env.INSTANT_TEX_TEST_OUTPUT?resolve(process.env.INSTANT_TEX_TEST_OUTPUT):tmpdir();mkdirSync(base,{recursive:true});
const root=mkdtempSync(join(base,'instant-tex-smoke-'));
const runner=join(root,process.platform==='win32'?'runner.exe':'runner');
const warm=process.argv.includes('--warm'); // package downloads are never implicit
const run=(cmd,args,options={})=>{const r=spawnSync(cmd,args,{encoding:'utf8',maxBuffer:1_000_000,timeout:400000,...options});if(r.error)throw r.error;return r;};
const expectOK=r=>assert.equal(r.status,0,`${r.stderr}\n${r.stdout}`.slice(-3500));
const filenames=[];
function docCase(id,text,extraFiles={}){const dir=join(root,id);mkdirSync(dir);writeFileSync(join(dir,'main.tex'),text);for(const [name,data] of Object.entries(extraFiles))writeFileSync(join(dir,name),data);return dir;}
function compile(dir,args=[]){return run(runner,[dir,...(warm?['--warm']:[]),...args]);}
function pdfText(dir){const file=join(dir,'main.pdf');const data=readFileSync(file);assert.ok(data.subarray(0,5).equals(Buffer.from('%PDF-')));assert.match(data.subarray(-2048).toString('latin1'),/%%EOF/);const r=run('pdftotext',[file,'-']);expectOK(r);filenames.push(file);return r.stdout.replace(/\s+/g,' ').trim();}
try {
  expectOK(run(process.env.RUSTC||'rustc',['--edition=2021',join(repo,'tests','native-compile.rs'),'-o',runner]));
  assert.equal(new Set(templates.map(t=>t.id)).size,templates.length);
  const blank=templates.find(t=>t.id==='empty'),fragment=templates.find(t=>t.id==='fragment');
  assert.equal(templates[0],blank,'the compilable blank document is the first choice');
  assert.equal(fragment.text,'');assert.equal(fragment.anchor,0);
  assert.ok(blank.text.slice(0,blank.anchor).endsWith('\\begin{document}\n'));
  assert.equal(blank.text.slice(blank.anchor),'\n\\end{document}\n');
  const typed='Первая строка нового документа.';
  const sources=templates.filter(t=>t.text).map(t=>t===blank?{...t,text:t.text.slice(0,t.anchor)+typed+t.text.slice(t.anchor)}:t);
  const builtIn=completeArticle(example);
  assert.equal(builtIn.text.slice(builtIn.anchor,-'\n\\end{document}\n'.length),example,'do not rewrite the shipped lesson');
  assert.equal(documentTemplate,blank.text);assert.equal(startPosition,blank.anchor);
  assert.equal(new DraftRenderer().render(documentTemplate).blocks.length,0);
  const firstText='First note: начало.';
  const first={id:'first-open',text:documentTemplate.slice(0,startPosition)+firstText+documentTemplate.slice(startPosition),anchor:startPosition};
  const extended=templates.find(t=>t.id==='basic');
  assert.ok(!/mathtools|enumitem|microtype|hyperref/.test(first.text));
  assert.ok(extended.text.includes('mathtools')&&first.text.slice(first.anchor).startsWith(firstText));
  const markers={'first-open':firstText,example:'Непрерывность функции',empty:typed,basic:'Условие задачи',analysis:'Определение',geometry:'соприкасающуюся плоскость',lab:'Синтетический пример',discrete:'База и предположение'};
  // Warm a representative trusted template first; each compile still runs exactly the
  // native runner, with untrusted mode, fixed switches, and a private directory.
  for(const t of [sources.find(t=>t.id==='lab'),sources.find(t=>t.id==='empty'),{id:'example',...builtIn},first,...sources.filter(t=>!['lab','empty'].includes(t.id))]){
    assert.ok(t.anchor>=0&&t.anchor<t.text.length);
    const draft=new DraftRenderer().render(t.text);assert.equal(draft.issues.length,0,JSON.stringify(draft.issues));
    const dir=docCase(t.id,t.text),r=compile(dir);expectOK(r);const text=pdfText(dir);assert.ok(text.includes(markers[t.id]),`${t.id}: ${text.slice(0,800)}`);
    console.log(`PASS Instant + full PDF: ${t.id} (${r.stdout.trim()})`);
  }
  const ref=docCase('references',String.raw`\documentclass{article}\begin{document}
First pass marker.\begin{equation}x=1\label{eq:first}\end{equation}
Checked reference: \ref{eq:first}.\end{document}`);
  expectOK(compile(ref));assert.match(pdfText(ref),/Checked reference: 1\./);console.log('PASS actual multipass label resolution');
  const fullOnlyText=String.raw`\documentclass{article}
\begin{document}
Current prose with \framebox[3em][l]{quiet} text.

A fixed \makebox[3em][l]{box} and a small \raisebox{.4ex}{lift} remain in the next paragraph.
\end{document}`;
  const live=new DraftRenderer().render(fullOnlyText);
  assert.deepEqual(live.issues.map(i=>i.command),['\\framebox'],'ordinary makebox and raisebox should not warn');
  assert.match(live.blocks[0].html,/Current prose with quiet text/);
  const fullOnly=docCase('inline-boxes',fullOnlyText);
  expectOK(compile(fullOnly));assert.match(pdfText(fullOnly),/Current prose with quiet text/);
  console.log('PASS LaTeX accepts makebox, raisebox and framebox while Instant keeps current readable prose');
  const bad=docCase('source-error','\\documentclass{article}\n\\begin{document}\n\\unknownStudyMacro\n\\end{document}');const e=compile(bad);assert.notEqual(e.status,0);assert.match(e.stderr,/main\.tex:3:|Undefined control sequence/i);assert.equal(existsSync(join(bad,'main.pdf')),false);console.log('PASS bad source returns TeX diagnostics, no artifact');
  const c=docCase('cancel','\\documentclass{article}\\begin{document}Stopped\\end{document}');const stopped=compile(c,['--cancel']);assert.notEqual(stopped.status,0);assert.match(stopped.stderr,/Build stopped/);console.log('PASS cancellation of a real engine process');
  const to=docCase('timeout','\\documentclass{article}\\begin{document}Deadline\\end{document}');const timed=compile(to,['--timeout']);assert.notEqual(timed.status,0);assert.match(timed.stderr,/timed out/);console.log('PASS timeout of a real engine process');
  console.log(`PASS ${filenames.length} independently readable PDFs${process.env.INSTANT_TEX_TEST_OUTPUT?'; evidence: '+root:''}`);
}finally{if(!process.env.INSTANT_TEX_TEST_OUTPUT)rmSync(root,{recursive:true,force:true});}
