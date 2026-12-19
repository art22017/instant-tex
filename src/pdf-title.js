// Native supplies the exact suggestion used by its save picker. The string
// response branch also keeps browser/development IPC fixtures useful.
export function pdfViewPayload(response, sourceName) {
  const source=typeof sourceName==='string'&&sourceName.trim()?sourceName:'Document';
  if(response&&typeof response.data==='string'&&typeof response.fileName==='string'&&
     /^(?![\s.])[^\r\n/\\]+\.pdf$/u.test(response.fileName))return {data:response.data,fileName:response.fileName,source};
  const leaf=source.split(/[\\/]/).filter(Boolean).at(-1)||'';
  const dot=leaf.lastIndexOf('.');
  const stem=dot>0?leaf.slice(0,dot):leaf;
  const safe=[...stem].filter(c=>/[\p{L}\p{N} _-]/u.test(c)).slice(0,80).join('').trim();
  return {data:typeof response==='string'?response:response?.data,fileName:(safe||'Document')+'.pdf',source};
}
