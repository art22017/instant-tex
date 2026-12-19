// The model returns replacement text, never editor offsets or file operations.
const MAX_SCOPE_BYTES=120_000,MAX_REPLACEMENT_BYTES=240_000,MAX_SUMMARY_BYTES=2_000;
const encoder=new TextEncoder();
const bytes=s=>encoder.encode(s).length;
const textLimit=(s,max)=>typeof s==='string'&&!s.includes('\0')&&bytes(s)<=max;

export function sourceScope(current,selection=null){
  if(!current?.tabId||!current.doc||!Number.isSafeInteger(current.doc.length))return null;
  const {doc,tabId}=current;
  if(selection&&(
    selection.tabId!==tabId||selection.doc!==doc||!Number.isSafeInteger(selection.from)||!Number.isSafeInteger(selection.to)||
    selection.from<0||selection.to<=selection.from||selection.to>doc.length))return null;
  const from=selection?.from??0,to=selection?.to??doc.length;
  if(to-from>MAX_SCOPE_BYTES)return null;
  const before=doc.sliceString(from,to);
  if(selection?.text!==undefined&&selection.text!==before)return null;
  if(!textLimit(before,MAX_SCOPE_BYTES)||selection&&before.length===0)return null;
  return Object.freeze({tabId,doc,from,to,before,selectionOnly:!!selection,name:current.name||'Current document'});
}
export function scopeStillCurrent(scope,current){
  return !!scope&&scope.tabId===current?.tabId&&scope.doc===current.doc;
}
export function workBody(scope){
  return scope.selectionOnly?{context:'',selection:scope.before}:{context:scope.before,selection:''};
}
export function parseWorkProposal(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||
    Object.keys(value).sort().join(',')!=='decision,replacement,summary'||
    !['replace','no_change'].includes(value.decision)||
    !textLimit(value.replacement,MAX_REPLACEMENT_BYTES)||
    !textLimit(value.summary,MAX_SUMMARY_BYTES)||!value.summary.trim()||/\p{Cc}/u.test(value.summary)||
    /\p{Cc}/u.test(value.replacement.replace(/[\n\r\t]/g,''))||
    value.decision==='no_change'&&value.replacement!=='')return null;
  return Object.freeze({decision:value.decision,replacement:value.replacement,summary:value.summary.trim()});
}
