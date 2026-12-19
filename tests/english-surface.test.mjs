import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {documentTemplate,startPosition,templates} from '../src/template.js';
import {DraftRenderer} from '../src/render.js';

const cyrillic=/\p{Script=Cyrillic}/u;
test('the application and export shell declare English and all shipped control labels are English',()=>{
  for(const name of ['index.html','export.html']){
    const html=readFileSync(new URL('../'+name,import.meta.url),'utf8');
    assert.match(html,/<html(?:\s+[^>]*)?\blang="en"/);
    assert.doesNotMatch(html,cyrillic);
  }
  for(const {title,description} of templates){
    assert.doesNotMatch(title+' '+description,cyrillic);
  }
  const chooser=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(chooser,/<span id="template-study-language">In Russian<\/span>/,'a single group label explains the worksheet language');
  for(const id of ['basic','analysis','geometry','lab','discrete']){
    const starter=templates.find(t=>t.id===id);
    assert.doesNotMatch(starter.description,/Russian template:/);
    assert.match(starter.text,cyrillic,'the chosen Russian-language worksheet should not be translated');
  }
});
test('a fresh draft has no demo title or sample text, and editing opens in the printable body',()=>{
  const blank=templates.find(t=>t.id==='empty');
  assert.equal(documentTemplate,blank.text);
  assert.equal(startPosition,blank.anchor);
  assert.equal(blank.name,'Untitled.tex');
  assert.ok(documentTemplate.startsWith('\\documentclass'));
  assert.ok(documentTemplate.slice(0,startPosition).endsWith('\\begin{document}\n'));
  assert.equal(documentTemplate.slice(startPosition),'\n\\end{document}\n');
  const renderer=new DraftRenderer();
  assert.equal(renderer.render(documentTemplate).blocks.length,0);
  const own='Заметки: étude #7';
  const filled=documentTemplate.slice(0,startPosition)+own+documentTemplate.slice(startPosition);
  assert.match(renderer.render(filled).blocks[0].html,/Заметки: étude #7/);
});
test('document language controls generated captions independently of the English app; neither cache nor export changes author text',()=>{
  const render=new DraftRenderer();
  const body=String.raw`\begin{document}
\begin{table}
\caption{Опыт A}
\end{table}
\begin{thebibliography}{1}
\bibitem{key} Мой источник.
\end{thebibliography}
\end{document}`;
  function source(options){return '\\documentclass{article}\n'+(options?'\\usepackage['+options+']{babel}\n':'')+body;}
  const out=(s,print=false)=>(print?render.renderForPrint(s):render.render(s)).blocks.map(b=>b.html).join('');
  for(const [language,label,references] of [['','Table','References'],['russian','Таблица','Список литературы'],['russian,english','Table','References'],['english,main=russian','Таблица','Список литературы']]){
    for(const built of [out(source(language)),out(source(language),true)]){
      assert.ok(built.includes(label+' 1. Опыт A'),built);
      assert.ok(built.includes('<h2>'+references+'</h2>'),built);
      assert.ok(built.includes('Мой источник.'),built);
    }
  }
});
