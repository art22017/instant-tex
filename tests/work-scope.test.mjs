import test from 'node:test';
import assert from 'node:assert/strict';
import {Text} from '@codemirror/state';
import {parseWorkProposal,scopeStillCurrent,sourceScope,workBody} from '../src/work-scope.js';
const document=text=>Text.of(text.split('\n'));
test('a selection sends only the exact editor range, including UTF-16 astral offsets',()=>{
  const current={tabId:'a',doc:document('секрет\n📐формула\nсекрет')};
  const from='секрет\n'.length,to=from+'📐формула'.length;
  const scope=sourceScope(current,{...current,from,to,text:'📐формула'});
  assert.deepEqual(workBody(scope),{context:'',selection:'📐формула'});
  assert.equal(scope.from,from);assert.equal(scope.to,to);
});
test('historical or mismatched selections never silently fall back to a full document',()=>{
  const current={tabId:'a',doc:document('private\nselected text')};
  for(const selection of [
    {from:0,to:3},{...current,tabId:'b',from:0,to:3},
    {...current,doc:document(current.doc.toString()),from:0,to:3},
    {...current,from:-1,to:3},{...current,from:0,to:0},
    {...current,from:0,to:3,text:'wrong'},
  ])assert.equal(sourceScope(current,selection),null);
});
test('a whole-document task stays tied to its exact tab and immutable revision',()=>{
  const current={tabId:'a',doc:document('исходник\nтекст')};
  const scope=sourceScope(current);
  assert.deepEqual(workBody(scope),{context:'исходник\nтекст',selection:''});
  assert.equal(scopeStillCurrent(scope,current),true);
  assert.equal(scopeStillCurrent(scope,{...current,tabId:'b'}),false);
  assert.equal(scopeStillCurrent(scope,{...current,doc:current.doc.replace(0,1,document('И'))}),false);
  const newcomer=sourceScope({tabId:'blank',doc:document('')});
  assert.deepEqual(workBody(newcomer),{context:'',selection:''});
});
test('an oversized scope is refused, never truncated to a different document',()=>{
  assert.equal(sourceScope({tabId:'x',doc:document('я'.repeat(60_001))}),null);
});
test('only bounded text-only replacements can be reviewed; empty replace can delete intentionally',()=>{
  assert.deepEqual(parseWorkProposal({decision:'replace',replacement:'',summary:'Удаление фрагмента'}),{decision:'replace',replacement:'',summary:'Удаление фрагмента'});
  assert.ok(parseWorkProposal({decision:'no_change',replacement:'',summary:'Без изменений'}));
  for(const proposal of [
    null,[],{decision:'no_change',replacement:'текст',summary:'Без изменений'},
    {decision:'shell',replacement:'text',summary:'Запуск'},
    {decision:'replace',replacement:'text',summary:''},
    {decision:'replace',replacement:'\0',summary:'Смена'},
    {decision:'replace',replacement:'я'.repeat(120_001),summary:'Размер'},
    {decision:'replace',replacement:'текст',summary:'ссылка',path:'/private/new.tex'},
  ])assert.equal(parseWorkProposal(proposal),null);
});
test('browser and native Work use the same UTF-8 field boundaries',()=>{
  const limit='😀'.repeat(30_000);
  assert.ok(sourceScope({tabId:'boundary',doc:document(limit)}));
  assert.equal(sourceScope({tabId:'boundary',doc:document(limit+'x')}),null);
  const proposal={decision:'replace',replacement:'ю'.repeat(120_000),summary:'я'.repeat(1_000)};
  assert.ok(parseWorkProposal(proposal));
  for(const patch of [
    {replacement:proposal.replacement+'x'},{summary:proposal.summary+'x'},
    {summary:'недопустим\nперенос'},{replacement:'текст\u0085'},
  ])assert.equal(parseWorkProposal({...proposal,...patch}),null);
  assert.ok(parseWorkProposal({...proposal,replacement:'строка\n\tкоманда'}));
});
