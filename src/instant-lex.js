// Fixed-width masking keeps all offsets in CodeMirror's source coordinates.
// Consume TeX control symbols first so \% is literal but \\% starts a comment.
const spaces=text=>text.replace(/[^\r\n]/g,' ');
function mask(text,ranges){
  if(!ranges.length)return text;
  const pieces=[];let at=0;
  for(const [from,to] of ranges){pieces.push(text.slice(at,from),spaces(text.slice(from,to)));at=to;}
  return pieces.join('')+text.slice(at);
}
export function verbEnd(source,delimiterAt){
  const delim=source[delimiterAt];
  if(!delim||/\s/.test(delim))return null;
  let end=delimiterAt+1;while(end<source.length&&!/[\r\n]/.test(source[end])&&source[end]!==delim)end++;
  return {end:source[end]===delim?end+1:end,closed:source[end]===delim};
}
export function instantLex(source,{words=false}={}){
  const comments=[],literal=[],controls=[];
  const re=/\\(?:[A-Za-z]+|[^\r\n])|%/g;let item;
  while((item=re.exec(source))){
    const command=item[0],from=item.index;
    if(command==='%'){
      let to=re.lastIndex;while(to<source.length&&!/[\r\n]/.test(source[to]))to++;
      comments.push([from,to]);re.lastIndex=to;continue;
    }
    if(command==='\\verb'){
      const delim=re.lastIndex+(source[re.lastIndex]==='*'?1:0),end=verbEnd(source,delim);
      if(end){literal.push([from,end.end]);re.lastIndex=end.end;continue;}
    }
    if(command==='\\begin'&&source[re.lastIndex]==='{'){
      const start=/^\{(verbatim\*?)\}/.exec(source.slice(re.lastIndex,re.lastIndex+14));
      if(start){
        const body=re.lastIndex+start[0].length;
        const close=start[1].endsWith('*')?/^[\t ]*\\end\{verbatim\*\}/gm:/^[\t ]*\\end\{verbatim\}/gm;
        close.lastIndex=body;const end=close.exec(source);
        literal.push([body,end?.index??source.length]);
        re.lastIndex=end?end.index+end[0].length:source.length;continue;
      }
    }
    if(words&&/^\\[A-Za-z]+$/.test(command))controls.push({from,to:re.lastIndex,command});
  }
  const cooked=mask(source,comments);
  return {cooked,structure:mask(cooked,literal),controls};
}
