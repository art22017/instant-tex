import {instantLex} from './instant-lex.js';

export const instantIssueDelay=280;

// This is a limitation of the preview engine, not a claim about a TeX build.
export function previewUnsupported(command,fragment,at){
  const error=new Error('Not rendered by Instant');
  error.previewToken={command,fragment,at};
  return error;
}
export function instantTokenLookup(source,block){
  if(!Number.isInteger(block.from)||!Number.isInteger(block.to)||block.from<0||block.to>source.length)return()=>null;
  const {cooked,controls}=instantLex(source.slice(block.from,block.to),{words:true});
  const byCommand=new Map(),byOffset=new Map(),fragments=new Map();
  for(const word of controls){
    if(!byCommand.has(word.command))byCommand.set(word.command,[]);
    byCommand.get(word.command).push(word);byOffset.set(word.from,word);
  }
  const site=word=>({from:block.from+word.from,to:block.from+word.to,command:word.command});
  return token=>{
    if(!token||!/^\\[A-Za-z]+$/.test(token.command)||!Number.isInteger(token.at)||
      typeof token.fragment!=='string'||token.fragment.slice(token.at,token.at+token.command.length)!==token.command)return null;
    const candidates=byCommand.get(token.command);
    if(!candidates)return null;
    // A single lexed control was already sufficient even if package/macro
    // processing changed the renderer's copy of its surrounding fragment.
    if(candidates.length===1)return site(candidates[0]);
    // Most findings share the current paragraph as context. Match its full
    // fragment once, then use a constant-time lookup for each command.
    const fragment=token.fragment;
    let match=fragments.get(fragment);
    if(!match){
      const first=cooked.indexOf(fragment);
      match={first,multiple:first>=0&&cooked.indexOf(fragment,first+1)>=0};
      fragments.set(fragment,match);
    }
    if(match.first<0)return null;
    if(!match.multiple){
      const word=byOffset.get(match.first+token.at);
      return word?.command===token.command?site(word):null;
    }
    // Repeated/mirrored fragments still need lexical context. Refuse an
    // ambiguous match, even when both spans spell the same command.
    let exact=null;
    for(const word of candidates){
      const over=word.from-token.at;
      if(over<0||!cooked.startsWith(fragment,over))continue;
      if(exact)return null;
      exact=word;
    }
    return exact?site(exact):null;
  };
}
export function identifyInstantToken(source,block,token){return instantTokenLookup(source,block)(token);}
export function changeWindow(before,after){
  let start=0,oldEnd=before.length,newEnd=after.length;
  while(start<oldEnd&&start<newEnd&&before[start]===after[start])start++;
  while(oldEnd>start&&newEnd>start&&before[oldEnd-1]===after[newEnd-1]){oldEnd--;newEnd--;}
  return {from:start,oldEnd,newEnd,unchanged:start===before.length&&start===after.length};
}
export function canRetainInstant(before,after,change){
  return !!before?.valid&&before.kind===after.kind&&before.env===after.env&&before.from===after.from&&
    (change.unchanged?before.to===after.to:change.from>=before.from&&
      change.from<=before.to&&change.oldEnd<=before.to&&change.newEnd<=after.to);
}
