import test from 'node:test';
import assert from 'node:assert/strict';
import {Text} from '@codemirror/state';
import {attachNativeSourceSites,boundedOutput,compilerOutput,parseBuildDiagnostics,positionForDiagnostic,unmatchedPreviewDiagnostics} from '../src/build-diagnostics.js';

test('a single actionable main.tex error from a true Tectonic failure is not counted three times',()=>{
 const text="TeX error: main.tex:7: Undefined control sequence\nnote: Running TeX ...\nerror: main.tex:7: Undefined control sequence\nerror: something bad happened inside XeTeX; its output follows:\n! Undefined control sequence.\nl.7 \\notARealOperator\nerror: the XeTeX engine had an unrecoverable error";
 const {rows,truncated}=parseBuildDiagnostics(text,{failed:true});assert.equal(truncated,false);assert.equal(rows.length,1);
 assert.deepEqual(rows[0],{severity:'error',file:'main.tex',line:7,column:null,message:'Undefined control sequence',primary:true});
});
test('allowed locations target the staged source only; never repurpose errors from a dependency',()=>{
 const doc=Text.of(['first','second','third']);
 const rows=parseBuildDiagnostics('error: ./main.tex:2:2: source\nerror: dir/main.tex:2: alien\nerror: main.tex:40: stale\nerror: main.tex:2:99: wrong column\nerror: C:\\texlive\\foo.sty:4: foreign').rows;
 assert.deepEqual(rows.map(row=>positionForDiagnostic(doc,row)),[7,null,null,null,null]);
 assert.equal(rows[1].file,'dir/main.tex');assert.equal(rows[4].file,'C:\\texlive\\foo.sty');
});
test('missing locations, infrastructure and cancellations cannot invent file lines',()=>{
 const [only]=parseBuildDiagnostics('Disk full.\nl.11 \\nested',{failed:true}).rows;
 assert.deepEqual([only.line,only.file,only.primary,only.message],[null,null,false,'Disk full.']);
 assert.equal(parseBuildDiagnostics('note: All done\nl.11 unused').rows.length,0);
 assert.equal(parseBuildDiagnostics('warning: other.sty:3: Font expired').rows[0].primary,false);
});
test('duplicate messages collapse but distinct files/levels survive; errors come before warnings',()=>{
 const rows=parseBuildDiagnostics('warning: main.tex:3: incomplete\nwarning: main.tex:3: incomplete\nwarning: example.sty:3: incomplete\nerror: main.tex:3: incomplete').rows;
 assert.deepEqual(rows.map(r=>[r.file,r.severity]),[['main.tex','error'],['main.tex','warning'],['example.sty','warning']]);
});
test('output decolors/bounds long lines; many distinct warnings are capped and marked',()=>{
 assert.equal(boundedOutput('an\x00si\n\x1b[31mred\x1b[0m'),'ansi\nred');
 const huge='a'.repeat(150000)+'TAIL';assert.ok(boundedOutput(huge).length<140000);assert.ok(boundedOutput(huge).endsWith('TAIL'));
 const {rows,truncated}=parseBuildDiagnostics(Array.from({length:220},(_,i)=>'warning: item '+i).join('\n')+'\nerror: real error',{failed:true});
 assert.equal(truncated,true);assert.equal(rows.length,160);assert.equal(rows[0].message,'real error');
});

test('the native wrapper never doubles an identical status line in Build output',()=>{
 const log='note: using only cached resource files\nerror: main.tex:3: Undefined control sequence\nl.3 \\macro';
 assert.equal(compilerOutput('TeX error: main.tex:3: Undefined control sequence\n'+log),log);
 const other='TeX error: unique infrastructure issue\n'+log;assert.equal(compilerOutput(other),other);
 assert.equal(compilerOutput('No space left on device.'),'No space left on device.');
});
test('coalesce only an exact corroborated macro failure, not another plausible issue',()=>{
 const doc=Text.of(['\\[','1 + \\macro','\\]']);
 const duplicate={message:'Undefined control sequence: \\macro at position 5',pos:0};
 const other={message:'Undefined control sequence: \\another at position 5',pos:0};
 const future={...duplicate,pos:doc.line(3).from};
 const output='error: main.tex:2: Undefined control sequence\nl.2 1 + \\macro';
 const rows=parseBuildDiagnostics(output,{failed:true}).rows;
 assert.deepEqual(unmatchedPreviewDiagnostics([duplicate,other,future],rows,doc,output),[other,future]);
 assert.deepEqual(unmatchedPreviewDiagnostics([duplicate],rows,Text.of(['\\macro','1 + \\macro']),output),[duplicate],'two uses; do not make a guess');
 assert.deepEqual(unmatchedPreviewDiagnostics([duplicate],rows,doc,'error: main.tex:2: Undefined control sequence'),[duplicate],'no engine context');
 const foreign=output.replace('main.tex','fragment.tex');
 assert.deepEqual(unmatchedPreviewDiagnostics([duplicate],parseBuildDiagnostics(foreign,{failed:true}).rows,doc,foreign),[duplicate],'external sources cannot eat editor warnings');
});
test('a failed warning-only return is not displayed as a warning-only build',()=>{
 const rows=parseBuildDiagnostics('warning: file not found',{failed:true}).rows;
 assert.deepEqual(rows.map(row=>row.severity),['warning','error']);
 assert.equal(rows.at(-1).line,null);
});

test('only the exact native error transcript and matching source prefix identify a command',()=>{
 const err='error: main.tex:2: Undefined control sequence';
 const doc=Text.of(['opening','prefix \\first and \\offending{1}','closing']);
 const log=err+'\n! Undefined control sequence.\nl.2 prefix \\first and \\offending';
 const site=attachNativeSourceSites(parseBuildDiagnostics(log,{failed:true}).rows,doc,log)[0].site;
 assert.deepEqual(site,{from:doc.line(2).from+18,to:doc.line(2).from+28,command:'\\offending'});
 const untrusted=[
   err+'\nl.2 prefix \\first and \\offending', // no actual TeX context header
   err+'\n! File disappeared.\nl.2 prefix \\first and \\offending',
   log.replace('l.2 prefix','l.3 prefix'), // different line
   log.replace('main.tex','fragment.tex'), // different file
   log.replace('prefix \\first and','a no-longer-current source prefix'), // different revision
   log+'\n! Undefined control sequence.\nl.2 prefix \\first', // ambiguous token
 ];
 for(const raw of untrusted){
   assert.equal(attachNativeSourceSites(parseBuildDiagnostics(raw,{failed:true}).rows,doc,raw)[0].site,undefined);
 }
});
test('a repeated word is only marked when the TeX prefix singles out its exact occurrence',()=>{
 const source='\\wrong{} then \\wrong{}';
 const doc=Text.of([source]),err='error: main.tex:1: Undefined control sequence\n! Undefined control sequence.\n';
 let raw=err+'l.1 \\wrong{} then \\wrong';
 assert.equal(attachNativeSourceSites(parseBuildDiagnostics(raw).rows,doc,raw)[0].site.from,source.lastIndexOf('\\wrong'));
 raw=err+'l.1 ...\\wrong';assert.equal(attachNativeSourceSites(parseBuildDiagnostics(raw).rows,doc,raw)[0].site,undefined);
});
