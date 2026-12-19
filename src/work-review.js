import {diffLines} from 'diff';
import {Transaction} from '@codemirror/state';
import {parseWorkProposal,scopeStillCurrent} from './work-scope.js';
import './work-review.css';

// Reviewing is detached from the live editor. Nothing previews as an actual
// modification, is autosaved, or leaves the user's machine when accepted.
export function initWorkReview({editor,$,toast,getCurrent,canApply=()=>true}){
  const dialog=$('work-review'),accept=$('work-accept'),reject=$('work-reject');
  let pending=null,restore=null;
  function difference(before,after){
    const left=$('work-before'),right=$('work-after');
    left.replaceChildren();right.replaceChildren();
    const changes=diffLines(before,after,{timeout:75,maxEditLength:1500});
    if(!changes){left.textContent=before;right.textContent=after;}
    else for(const c of changes){
      const node=document.createElement('span');
      node.textContent=c.value;
      if(c.added)node.className='work-added';
      if(c.removed)node.className='work-removed';
      if(!c.added)left.append(node);
      if(!c.removed)right.append(c.added?node:node.cloneNode(true));
    }
    left.scrollTop=0;right.scrollTop=0;
  }
  function open(scope,value,onDecision){
    const proposal=parseWorkProposal(value);
    if(!proposal||proposal.decision!=='replace'||!scopeStillCurrent(scope,getCurrent())){
      toast('Return to the unchanged document or request the edit again.');return false;
    }
    if(document.querySelector('dialog[open]'))return false;
    restore=document.activeElement;
    pending={scope,proposal,onDecision};
    $('work-review-summary').textContent=proposal.summary;
    $('work-review-scope').textContent=(scope.selectionOnly?'Selection only':'Entire document')+' · '+scope.name;
    difference(scope.before,proposal.replacement);
    dialog.showModal();reject.focus({preventScroll:true});return true;
  }
  function decide(wantApply){
    if(!pending)return;
    const {scope,proposal,onDecision}=pending;
    if(wantApply&&(!scopeStillCurrent(scope,getCurrent())||!canApply())){
      toast('The document changed. The edit was not applied.');
      dialog.close();onDecision?.('stale');return;
    }
    if(wantApply){
      editor.dispatch({changes:{from:scope.from,to:scope.to,insert:proposal.replacement},
        selection:{anchor:scope.from+proposal.replacement.length},
        annotations:Transaction.userEvent.of('input.work'),scrollIntoView:true});
      restore=null;
      dialog.close();editor.focus();onDecision?.('applied');return;
    }
    dialog.close();onDecision?.('rejected');
  }
  accept.onclick=()=>decide(true);reject.onclick=()=>decide(false);
  $('work-review-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    pending=null;
    if(restore?.isConnected&&restore.getClientRects().length)restore.focus({preventScroll:true});
    else if(restore){const composer=$('ai-question');if(composer?.getClientRects().length)composer.focus({preventScroll:true});else editor.focus();}
    restore=null;
  });
  return{open,get pending(){return dialog.open?pending:null;}};
}
