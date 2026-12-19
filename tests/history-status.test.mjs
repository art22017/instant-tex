import test from 'node:test';
import assert from 'node:assert/strict';
import {historyStatus} from '../src/history-status.js';
test('only exact app labels get translated, never arbitrary errors, paths, or substrings',()=>{
  assert.equal(historyStatus('Готово'),'Done');
  assert.equal(historyStatus('Правка отклонена'),'Edit rejected');
  for(const external of ['Ошибка: сервер не отвечает','Файл /Готово/отчёт.tex недоступен','__proto__','Constructor','Готово: /Данные.tex'])
    assert.equal(historyStatus(external),external);
  assert.equal(historyStatus(null),'');
});
test('a restored proposal cannot offer review without the in-memory proposal',()=>{
  assert.equal(historyStatus('Можно проверить правку',false),'This suggestion expired. Request it again.');
  assert.equal(historyStatus('Edit ready to review',false),'This suggestion expired. Request it again.');
  assert.equal(historyStatus('Edit ready to review',true),'Edit ready to review');
});
