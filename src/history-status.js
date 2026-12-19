// R7 persisted interface labels as prose. Translate only known product statuses on
// display, never arbitrary errors, model output, selected text or the stored data.
const oldLabels=new Map([
  ['Готово','Done'],['Остановлено','Stopped'],['Прервано','Interrupted'],
  ['ChatGPT отвечает…','Interrupted'],['Codex готовит предложение…','Interrupted'],
  ['Останавливаем…','Interrupted'],
  ['Правка применена к черновику','Edit applied to draft'],['Правка отклонена','Edit rejected'],
  ['Правка устарела; исходник не изменён','Edit out of date; source unchanged'],
  ['Документ изменился. Запроси правку ещё раз.','The document changed. Request the edit again.'],
  ['Codex не предложил изменений','No changes proposed'],
  ['Давнее предложение скрыто. Можно запросить снова.','This older suggestion expired. You can request it again.'],
  ['Можно проверить правку','Edit ready to review'],
  ['Не удалось выполнить запрос в ChatGPT.','ChatGPT could not complete the request.'],
  ['Codex не вернул правку. Исходник не изменён.','No edit returned. The source is unchanged.'],
]);
export function historyStatus(status,liveProposal=false){
  if(typeof status!=='string')return '';
  const label=oldLabels.get(status)??status;
  // A proposal belongs to an in-memory source snapshot and is deliberately
  // not serialized. Do not promise a Review action after a restart.
  return label==='Edit ready to review'&&!liveProposal?'This suggestion expired. Request it again.':label;
}
