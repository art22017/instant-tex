// Display-only enumitem patterns. No counter redefinitions or package code.
export function listOptions(option,ordered){
  const result={start:1,label:null,compact:false,ignored:false};
  for(let i=0,from=0,depth=0;i<=option.length;i++){
    const c=option[i];if(c==='\\'){i++;continue;}if(c==='{')depth++;if(c==='}')depth--;
    if(i<option.length&&(c!==','||depth))continue;
    const value=option.slice(from,i).trim();from=i+1;if(!value)continue;
    if(/^(nosep|noitemsep)$/.test(value)){result.compact=true;continue;}
    if(/^leftmargin\s*=\s*\*$/.test(value))continue; // Instant has its own responsive margins.
    const start=/^start\s*=\s*([1-9]\d{0,3})$/.exec(value);
    if(start&&ordered){result.start=Number(start[1]);continue;}
    let label=/^label\s*=\s*(.+)$/.exec(value)?.[1]?.trim();
    if(label?.startsWith('{')&&label.endsWith('}'))label=label.slice(1,-1).trim();
    const counter=label&&/^([^\\{}<>%#&\r\n]{0,20})\\(arabic|alph|Alph|roman|Roman)\*([^\\{}<>%#&\r\n]{0,20})$/.exec(label);
    if(counter&&ordered){result.label={prefix:counter[1],kind:counter[2],suffix:counter[3]};continue;}
    result.ignored=true;
  }
  return result;
}
const romans=[[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],
  [50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']];
export function listMarker(n,pattern){
  let s=String(n);
  if(n>0&&n<=26&&/^[aA]lph$/.test(pattern.kind)){
    s=String.fromCharCode((pattern.kind==='Alph'?64:96)+n);
  }else if(n>0&&n<=3999&&/^[rR]oman$/.test(pattern.kind)){
    s='';for(const [v,symbol] of romans)while(n>=v){n-=v;s+=symbol;}
    if(pattern.kind==='roman')s=s.toLowerCase();
  }
  return pattern.prefix+s+pattern.suffix;
}
