// Source ranges for direct captions in an ordinary figure or table. TeX
// comments and literal examples have already been masked at fixed offsets.
import {instantLex} from './instant-lex.js';
export function findFloatCaptions(source,groupAt) {
  const shape=instantLex(source).structure, tokens=/\\(?:[A-Za-z]+|[^\r\n])|[{}]/g;
  let braces=0,env=0,m;const found=[];
  while((m=tokens.exec(shape))){
    const t=m[0];
    if(t==='{'){braces++;continue;}if(t==='}'){braces=Math.max(0,braces-1);continue;}
    if(braces)continue;
    if(t==='\\begin'){env++;continue;}if(t==='\\end'){env=Math.max(0,env-1);continue;}
    if(env||t!=='\\caption')continue;
    let at=tokens.lastIndex;
    while(/\s/.test(shape[at]||'')&&at<shape.length)at++;
    if(shape[at]==='*')continue; // a package-defined command, not the numbered LaTeX caption
    if(shape[at]==='['){
      // LaTeX's optional list caption ends at an unbraced ]. Only the long
      // caption belongs in the article. Keep TeX control symbols intact.
      let closed=false;
      for(at++;at<shape.length;at++){
        if(shape[at]==='\\'){at++;continue;}
        if(shape[at]==='{'){at=groupAt(shape,at).end-1;continue;}
        if(shape[at]===']'){at++;closed=true;break;}
      }
      if(!closed)throw new Error('Unclosed short caption');
    }
    const group=groupAt(source,at);
    found.push({from:m.index,to:group.end,text:group.value});tokens.lastIndex=group.end;
  }
  return found;
}
