import assert from 'node:assert/strict';
import test from 'node:test';
import {EditorState} from '@codemirror/state';
import {editorChanges,mergeText,resolveText} from '../src/file-merge.js';

const original='% SOURCE BEFORE', editor='% EDITOR VERSION', disk='% DISK VERSION';
const tail='% local tail notation';
function journal(eol='\n') {
  const base=[original,...Array.from({length:125},(_,i)=>'Серия '+(i+1)+'.')].join(eol)+eol;
  const local=base.replace(original,editor)+tail+eol;
  const remote=base.replace(original,disk).replace('Серия 110.','Серия 110 DISK.');
  const expected=choice=>base.replace(original,choice).replace('Серия 110.','Серия 110 DISK.')+tail+eol;
  return {base,local,remote,expected};
}

test('review presents the exact first line from each side, even if matching characters scatter',()=>{
  const {base,local,remote}=journal();
  const plan=mergeText(base,local,remote);
  assert.deepEqual(plan.conflicts.map(({base,local,remote})=>[base,local,remote]),
    [[original+'\n',editor+'\n',disk+'\n']]);
});

for(const [side,value] of [['local',editor],['remote',disk],['both',editor+'\n'+disk]]) {
  test(`choosing ${side} only resolves the reviewed line and retains both independent edits`,()=>{
    const {base,local,remote,expected}=journal();
    const plan=mergeText(base,local,remote);
    const result=resolveText(plan,[side]);
    assert.equal(result,expected(value));
    assert.equal(EditorState.create({doc:local}).update({changes:editorChanges(local,result)}).state.doc.toString(),result);
  });
}

test('two reviewed lines can independently choose different exact variants',()=>{
  const base=[original,'unchanged anchor',original,'unchanged last line'].join('\n');
  const local=[editor,'unchanged anchor',editor,'unchanged last line'].join('\n');
  const remote=[disk,'unchanged anchor',disk,'disk-only last line'].join('\n');
  const plan=mergeText(base,local,remote);
  assert.deepEqual(plan.conflicts.map(({local,remote})=>[local,remote]),[[editor+'\n',disk+'\n'],[editor+'\n',disk+'\n']]);
  assert.equal(resolveText(plan,['remote','local']),[disk,'unchanged anchor',editor,'disk-only last line'].join('\n'));
});

test('choosing either version of a CRLF line preserves source line endings and independent edits',()=>{
  const {base,local,remote,expected}=journal('\r\n');
  const plan=mergeText(base,local,remote);
  assert.deepEqual(plan.conflicts.map(({local,remote})=>[local,remote]),[[editor+'\r\n',disk+'\r\n']]);
  assert.equal(resolveText(plan,['local']),expected(editor));
  assert.equal(resolveText(plan,['remote']),expected(disk));
  assert.equal(resolveText(plan,['both']),expected(editor+'\r\n'+disk));
});

test('a whole-line conflict without a terminal newline shows both exact original variants',()=>{
  const plan=mergeText(original,editor,disk);
  assert.equal(resolveText(plan,['local']),editor);
  assert.equal(resolveText(plan,['remote']),disk);
  assert.equal(resolveText(plan,['both']),editor+'\n'+disk);
});

test('unambiguous same-line edits still merge without a conflict prompt',()=>{
  const plan=mergeText('radius=3; width=5\n','radius=4; width=5\n','radius=3; width=7\n');
  assert.equal(plan.conflicts.length,0);
  assert.equal(resolveText(plan),'radius=4; width=7\n');
});
