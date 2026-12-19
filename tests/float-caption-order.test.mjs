import test from 'node:test';
import assert from 'node:assert/strict';
import {DraftRenderer,parse} from '../src/render.js';

const renderer=()=>new DraftRenderer({resolveImage:()=> 'data:image/png;base64,abc'});
const table=String.raw`\begin{tabular}{c}Measured cell\\\end{tabular}`;
const image=String.raw`\includegraphics{trace.png}`;
const make=(name,body)=>'\\begin{'+name+'}\n'+body+'\n\\end{'+name+'}';
function html(source,print=false){
  const r=renderer(), result=print?r.renderForPrint(source):r.render(source);
  assert.deepEqual(result.issues,[]);return result.blocks.map(b=>b.html).join('');
}
test('table and figure captions stay before or after their contents in Instant and Instant print',()=>{
  for(const [kind,child,match] of [['table',table,'<table '],['figure',image,'<img ']]){
    for(const before of [true,false]){
      const title=String.raw`\caption{Published reading}\label{sample}`;
      const source=make(kind,(before?[title,child]:[child,title]).join('\n'))+'\nSee \\ref{sample}.';
      for(const print of [false,true]){
        const out=html(source,print),caption=out.indexOf('<figcaption>'),content=out.indexOf(match);
        assert.ok(caption>=0&&content>=0,out);
        assert.equal(caption<content,before,`${kind} ${before?'above':'below'}, print=${print}`);
        assert.match(out,/See <[^>]+>1</);
      }
    }
  }
});
test('optional list caption, nested text, source offsets and author’s reading order survive',()=>{
  const moving=String.raw`\caption[Short {with ] inside}]{Full \emph{description}}`;
  const source=make('table','Before.\n'+moving+'\n'+table+'\nAfter.');
  const out=html(source);assert.ok(out.indexOf('Before.')<out.indexOf('Full <em>description'));
  assert.ok(out.indexOf('Full <em>description')<out.indexOf('<table ')&&out.indexOf('<table ')<out.indexOf('After.'));
  assert.match(out,/Full <em>description<\/em>/);assert.ok(!out.includes('Short'));
  const child=parse(source)[0].children.find(b=>b.kind==='tabular');
  assert.equal(child.from,source.indexOf('\\begin{tabular}'));
});
test('literal or commented caption text does not select the side or replace the actual caption',()=>{
  const source=make('table',String.raw`% \caption{not a caption}
\verb|\caption{verbatim}|
`+table+String.raw`
\caption{After the table}`);
  const out=html(source);assert.ok(out.indexOf('<table ')<out.indexOf('<figcaption>'));assert.equal(out.match(/<figcaption>/g).length,1);assert.match(out,/Table 1\. After the table/);
});

test('two direct captions keep both texts, numbers and labels without fabricating a second HTML figcaption',()=>{
  const s=make('table',String.raw`\caption{First}\label{a}`+'\n'+table+'\n'+String.raw`\caption{Second}\label{b}`);
  const out=html(s+'\n'+String.raw`See \ref{a} and \ref{b}.`);
  assert.ok(out.indexOf('Table 1. First')<out.indexOf('<table ')&&out.indexOf('<table ')<out.indexOf('Table 2. Second'));
  assert.equal(out.match(/<figcaption>/g).length,1);assert.match(out,/See <[^>]+>1<\/a> and <[^>]+>2<\/a>/);
});
