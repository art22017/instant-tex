import {historyStatus} from './history-status.js';
import {initCodexUI} from './codex-ui.js';
import DOMPurify from 'dompurify';
import {renderMarkdown} from './markdown.js';
import {icon} from './icons.js';
import {initChatScroll} from './chat-scroll.js';
import {askDecision} from './decision.js';
import {parseWorkProposal,scopeStillCurrent,sourceScope,workBody} from './work-scope.js';

const safe=html=>DOMPurify.sanitize(html,{FORBID_TAGS:['img','iframe','video','audio','style'],FORBID_ATTR:['id']});
const short=text=>text.length>420?text.slice(0,420)+'…':text;
export function previewSelection(range){
  const container=document.createElement('div');container.append(range.cloneContents());
  const closest=range.commonAncestorContainer.nodeType===1?range.commonAncestorContainer:range.commonAncestorContainer.parentElement;
  const math=closest.closest('.katex');
  if(math){container.replaceChildren(math.cloneNode(true));}
  const plain=container.cloneNode(true);
  plain.querySelectorAll('.katex').forEach(el=>{const tex=el.querySelector('annotation')?.textContent;el.replaceWith(document.createTextNode(tex?'\\('+tex+'\\)':el.textContent));});
  plain.querySelectorAll('.katex-mathml').forEach(el=>el.remove());
  const text=plain.textContent.trim();
  let budget=420;
  const walker=document.createTreeWalker(container,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest('.katex-mathml')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
  while(walker.nextNode()){
    const node=walker.currentNode;
    if(node.textContent.length<=budget){budget-=node.textContent.length;continue;}
    const cut=document.createRange(),formula=node.parentElement.closest('.katex');
    if(formula)cut.setStartAfter(formula);else cut.setStart(node,budget);
    cut.setEnd(container,container.childNodes.length);cut.deleteContents();container.append('…');break;
  }
  let html=safe(container.innerHTML);
  if(html.length>24000){container.textContent=short(text);html=container.innerHTML;}
  return{type:'preview',text,html};
}

export function initAI({api,$,getCurrent,toast,workReview,preferences}){
  let chats=[],active=null,anchor=null,position=null,origin=null,mode='ask',job=null,frame=0,showingHistory=false;
  const ranges=new WeakMap(),proposals=new Map(),scroll=initChatScroll($('ai-answer'));
  const codex=initCodexUI({$,api,onChange:()=>render()});
  const panel=$('ai-panel'),heading=panel.querySelector('.ai-heading'),questionBox=$('ai-question');
  const form=$('ai-form'),answer=$('ai-answer'),answerTools=panel.querySelector('.ai-answer-tools');
  const modes=heading.querySelector('.ai-modes');
  const gear=$('ai-settings'),currentModel=$('ai-current-model'),scopeLabel=$('ai-scope');
  gear.setAttribute('aria-controls','settings-dialog');
  gear.setAttribute('aria-haspopup','dialog');
  let settingsOpen=false;
  answer.tabIndex=-1;answer.setAttribute('role','region');answer.setAttribute('aria-label','Chat transcript');
  const loaded=Promise.resolve(api?.loadChats()).then(value=>{
    if(Array.isArray(value))chats=value.filter(c=>c&&Array.isArray(c.turns)).slice(0,60);
  }).catch(()=>toast('Could not load chat history'));
  function persist(){
    if(api)void api.saveChats(chats.filter(c=>c.turns.length).slice(0,60)).catch(()=>toast('Could not save chat history'));
  }
  function place(x,y){
    position={x:Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,x)),y:Math.max(52,Math.min(innerHeight-panel.offsetHeight-8,y))};
    panel.style.left=position.x+'px';panel.style.top=position.y+'px';panel.style.right='auto';panel.style.bottom='auto';
  }
  function locate(){
    panel.classList.toggle('selection-chat',!!anchor);
    for(const prop of ['left','top','right','bottom'])panel.style[prop]='';
    if(position){place(position.x,position.y);return;}
    if(!anchor)return;
    const w=panel.offsetWidth,h=panel.offsetHeight,gap=12;
    let x=anchor.left,y=anchor.bottom+gap;
    if(anchor.right+gap+w<=innerWidth-12){x=anchor.right+gap;y=anchor.top;}
    else if(anchor.left-gap-w>=12){x=anchor.left-gap-w;y=anchor.top;}
    else if(anchor.bottom+gap+h>innerHeight-12)y=anchor.top-gap-h;
    panel.style.left=Math.max(12,Math.min(innerWidth-w-12,x))+'px';
    panel.style.top=Math.max(52,Math.min(innerHeight-h-12,y))+'px';panel.style.right='auto';panel.style.bottom='auto';
  }
  let drag=null,suspendedForSettings=false;
  heading.title='Drag to move the panel';
  heading.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('button,input,[role="tablist"]'))return;
    const r=panel.getBoundingClientRect();drag={dx:e.clientX-r.left,dy:e.clientY-r.top};
    heading.setPointerCapture(e.pointerId);e.preventDefault();
  });
  heading.addEventListener('pointermove',e=>{if(drag)place(e.clientX-drag.dx,e.clientY-drag.dy);});
  for(const event of ['pointerup','pointercancel','lostpointercapture'])heading.addEventListener(event,()=>{drag=null;});

  function archived(){
    return !!active?.turns?.length&&active.turns.every(t=>t?.provider!=='codex');
  }
  function selectionForWork(){
    if(!active?.selection)return null;
    // Older conversations only stored quotations, never a live editor range.
    return active.selection.type==='code'?ranges.get(active)||false:false;
  }
  function setMode(next){
    if(job||archived()||next==='work'&&selectionForWork()===false)return;
    mode=next==='work'?'work':'ask';if(active)active.mode=mode;render();
  }
  $('ai-ask-mode').onclick=()=>setMode('ask');$('ai-work-mode').onclick=()=>setMode('work');
  function drawSelection(){
    const el=$('ai-selection'),s=active?.selection;
    el.hidden=showingHistory||!s?.text;el.className=s?.type==='preview'?'selection-preview':'selection-code';
    const body=el.querySelector('.selection-excerpt');body.replaceChildren();
    if(el.selection!==s){el.open=false;el.selection=s;}
    if(!s?.text)return;
    el.querySelector('summary').textContent=short(s.text.trim().replace(/\s+/g,' '));
    if(s.type==='preview')body.innerHTML=safe(s.html||'');else body.textContent=s.text;
  }
  function updateComposer(){
    const s=active?.selection,archive=archived(),allowWork=selectionForWork()!==false;
    const connected=codex.signedIn&&!!codex.model,compact=!connected&&!job&&!active?.turns.length;
    panel.classList.toggle('connection-only',compact);
    $('ai-new').hidden=gear.hidden=modes.hidden=compact;
    if(compact)settingsOpen=false;
    const expanded=(compact||settingsOpen)&&!showingHistory;
    codex.setExpanded(expanded);
    gear.setAttribute('aria-expanded',String(!$('settings-chatgpt').hidden));
    $('ai-context').hidden=expanded||showingHistory||!connected;
    answer.hidden=showingHistory||compact;
    answerTools.hidden=answer.hidden||(!active?.turns.length&&!$('ai-status').textContent);
    form.hidden=showingHistory||compact||(!connected&&!questionBox.value);
    $('ai-ask-mode').setAttribute('aria-selected',String(mode==='ask'));
    $('ai-work-mode').setAttribute('aria-selected',String(mode==='work'));
    $('ai-work-mode').disabled=!!job||archive||!allowWork||!connected;
    $('ai-work-mode').title=allowWork?'Propose a LaTeX edit':'Select LaTeX source to edit. Preview selections and archived chats are read-only.';
    $('ai-ask-mode').disabled=!!job||archive||!connected;
    $('ai-send').disabled=!!job||archive||!codex.canSend||!questionBox.value.trim();$('ai-stop').hidden=!job;$('ai-stop').disabled=!!job?.stopping;
    $('ai-send').setAttribute('aria-label',mode==='work'?'Propose edit':'Send question');
    $('ai-send').title=mode==='work'?'Propose edit':'Send question';
    questionBox.placeholder=mode==='work'?'Describe the edit…':'Ask a question…';
    questionBox.disabled=archive||!connected;
    codex.setScope(!!s?.text,mode==='work');codex.disable(!!job);
    const target=s?.text?s.type==='preview'?'Preview selection':'Source selection':'Active document';
    scopeLabel.textContent=target+(mode==='ask'?' + chat':'');
    scopeLabel.title=codex.disclosure;scopeLabel.setAttribute('aria-description',codex.disclosure);
    currentModel.textContent=codex.modelLabel;
    currentModel.title='Change model · '+codex.modelLabel;
    $('ai-ask-mode').tabIndex=mode==='ask'?0:-1;
    $('ai-work-mode').tabIndex=mode==='work'?0:-1;
  }
  function workCard(card,turn){
    const task=proposals.get(turn);
    card.hidden=!task;
    if(!task){card.replaceChildren();card.entry=null;return;}
    if(card.entry!==task){
      card.entry=task;card.replaceChildren();
      const memo=document.createElement('p');memo.textContent='Review the proposed edit before applying it. Your source is unchanged.';
      const review=document.createElement('button');review.type='button';review.dataset.workReview='';review.textContent='Review edit';
      review.onclick=()=>{
        if(!scopeStillCurrent(task.scope,getCurrent())){toast('This suggestion is for a different version of the document.');return;}
        workReview.open(task.scope,task.proposal,decision=>{
          proposals.delete(turn);
          turn.status=decision==='applied'?'Edit applied to draft':decision==='rejected'?'Edit rejected':'Edit out of date; source unchanged';
          persist();render();
        });
      };
      card.append(memo,review);
    }
    const usable=scopeStillCurrent(task.scope,getCurrent());
    card.querySelector('button').disabled=!usable;
    card.querySelector('p').textContent=usable?'Review the proposed edit before applying it. Your source is unchanged.':
      'This edit is for a different tab or an earlier version of this document.';
  }
  function render(forceBottom=false){
    if(frame)cancelAnimationFrame(frame);frame=0;scroll.beforeRender();
    const turns=active?.turns||[],el=$('ai-answer');
    const setupFocused=$('codex-settings').contains(document.activeElement);
    const had=panel.classList.contains('has-turns'),wasCompact=panel.classList.contains('connection-only');
    panel.classList.toggle('has-turns',turns.length>0);
    turns.forEach((turn,i)=>{
      let row=el.children[i];
      if(!row){
        row=document.createElement('section');row.className='ai-turn';
        for(const cls of ['ai-user','ai-response','work-proposal-card']){
          const node=document.createElement('div');node.className=cls;row.append(node);
        }
        el.append(row);
      }
      if(row.turn!==turn){row.turn=turn;row.lastAnswer=undefined;row.lastChild.entry=null;}
      row.firstChild.textContent=typeof turn?.question==='string'?turn.question:'';
      const answer=typeof turn?.answer==='string'?turn.answer:'';
      if(row.lastAnswer!==answer){row.children[1].innerHTML=safe(renderMarkdown(answer));row.lastAnswer=answer;}
      workCard(row.lastChild,turn);
    });
    while(el.children.length>turns.length)el.lastChild.remove();
    const last=turns.at(-1);
    $('ai-copy').disabled=!last?.answer;
    $('ai-status').textContent=job?job.stopping?'Stopping…':job.mode==='work'?'Preparing an edit…':'Waiting for ChatGPT…':
      archived()?'This chat was saved by an earlier version. Start a new chat to continue.':historyStatus(last?.status,proposals.has(last))||
      (active?.selection?.type==='preview'?'You can ask about this preview. Select LaTeX source to edit it.':'');
    updateComposer();scroll.afterRender(forceBottom);
    const compact=panel.classList.contains('connection-only');
    if(!panel.hidden&&(compact||wasCompact!==compact||had!==(turns.length>0)))locate();
    if(wasCompact&&!compact&&setupFocused&&!showingHistory&&!panel.hidden)focusEntry();
  }
  function setHistory(show){
    settingsOpen=false;
    showingHistory=show;$('ai-history').hidden=!show;
    $('ai-history-toggle').setAttribute('aria-pressed',String(show));drawSelection();
    if(show)renderHistory();else scroll.toBottom();
    updateComposer();
    if(!panel.hidden&&panel.classList.contains('connection-only'))locate();
  }
  function renderHistory(){
    const el=$('ai-history');el.replaceChildren();
    const stored=chats.filter(c=>c.turns.length);
    if(!stored.length){const p=document.createElement('p');p.textContent='No chats yet';el.append(p);}
    for(const chat of stored){
      const row=document.createElement('div');row.className='chat-history-row';
      const button=document.createElement('button');button.className='chat-history-open';button.type='button';
      const label=document.createElement('strong');label.textContent=short(chat.turns[0]?.question||'Chat');
      const kind=document.createElement('small');
      kind.textContent=(chat.selection?.type==='preview'?'Preview':chat.selection?.text?'Source':'Document')+' ('+new Date(chat.created).toLocaleDateString('en-US')+')';
      button.append(label,kind);
      button.onclick=()=>{
        active=chat;mode=chat.mode==='work'&&selectionForWork()!==false&&!archived()?'work':'ask';
        anchor=null;questionBox.value='';setHistory(false);render(true);locate();
        focusEntry(true);
      };
      const remove=document.createElement('button');remove.type='button';remove.innerHTML=icon('trash');
      remove.title='Delete chat';remove.setAttribute('aria-label','Delete chat');
      remove.onclick=async()=>{
        if(job?.chat===chat){toast('Stop the active request before deleting this chat');return;}
        if(await askDecision({title:'Delete this chat?',body:'This removes the conversation from local history.',discard:'Delete chat'})!=='discard')return;
        if(job?.chat===chat)return;
        for(const turn of chat.turns)proposals.delete(turn);
        chats=chats.filter(c=>c!==chat);if(active===chat){active=null;mode='ask';drawSelection();}
        renderHistory();persist();
      };
      row.append(button,remove);el.append(row);
    }
  }
  function newChat(selection=null){
    active={id:crypto.randomUUID(),created:Date.now(),mode:'ask',selection:selection?{type:selection.type,text:selection.text,html:selection.html||''}:null,turns:[]};
    mode='ask';
    if(selection?.type==='code'&&selection.source)ranges.set(active,selection.source);
    chats.unshift(active);chats=chats.slice(0,60);anchor=selection?.rect||null;if(selection)position=null;
    questionBox.value='';setHistory(false);render(true);locate();
  }
  async function open(selection=null){
    const invoker=document.activeElement;
    await loaded;
    if(panel.hidden)origin=selection
      ?selection?.type==='preview'?$('preview-scroll'):$('editor')?.querySelector('.cm-content')
      :invoker;
    panel.hidden=false;$('ai-toggle').setAttribute('aria-expanded','true');
    if(selection||!active||(active.selection&&!suspendedForSettings&&!job&&!questionBox.value&&!active.turns.length))newChat(selection);
    else {anchor=null;setHistory(false);render(true);locate();}
    suspendedForSettings=false;focusEntry();
    await codex.refresh();
  }
  function focusEntry(preferTranscript=false){
    if(!answer.hidden&&active?.turns.length&&(preferTranscript||questionBox.disabled))answer.focus({preventScroll:true});
    else if(!form.hidden&&!questionBox.disabled)questionBox.focus({preventScroll:true});
    else if(!codex.focus())$('ai-close').focus({preventScroll:true});
  }
  function close(){
    settingsOpen=false;codex.closeChoices();panel.hidden=true;$('ai-toggle').setAttribute('aria-expanded','false');
    const target=[origin,$('it-file-toggle')].find(el=>el?.isConnected&&el!==document.body&&!el.closest('[hidden]')&&el.getClientRects().length);
    target?.focus({preventScroll:true});
    origin=null;
  }
  async function cancel(){
    const request=job;
    if(!request||request.stopping)return;
    request.stopping=true;request.discarded=true;request.proposal=null;render();
    try{await codex.cancel(request.id);}catch(error){
      if(job===request){request.stopping=false;toast(error.message);render();}
    }
  }
  function remember(turn,scope,proposal){
    if(!scopeStillCurrent(scope,getCurrent())&&scope.tabId===getCurrent()?.tabId){
      turn.status='The document changed. Request the edit again.';return;
    }
    if(proposal.decision==='no_change'||proposal.replacement===scope.before){
      turn.status='No changes proposed';return;
    }
    if(proposals.size>=4){
      const oldest=proposals.keys().next().value;proposals.delete(oldest);oldest.status='This older suggestion expired. You can request it again.';
    }
    proposals.set(turn,{scope,proposal});turn.status='Edit ready to review';
  }
  const events=Promise.resolve().then(()=>api?.onAIEvent(event=>{
    const request=job;
    if(!request||!event||event.id!==request.id)return;
    if(event.type==='chunk'){
      if(request.mode==='ask'&&!request.discarded&&typeof event.text==='string'&&request.turn.answer.length+event.text.length<=750_000){
        request.turn.answer+=event.text;if(!frame)frame=requestAnimationFrame(()=>render());
      }
      return;
    }
    if(event.type==='work-proposal'){
      if(request.mode==='work'&&!request.discarded)request.proposal=parseWorkProposal(event.proposal);
      return;
    }
    if(!['done','stopped','error'].includes(event.type))return;
    job=null;
    const {turn}=request;
    if(request.discarded||event.type==='stopped'){turn.status='Stopped';}
    else if(event.type==='error'){turn.status=typeof event.message==='string'?event.message:'ChatGPT could not complete the request.';}
    else if(request.mode==='ask'){turn.status='Done';}
    else if(request.proposal){
      turn.answer=request.proposal.summary;remember(turn,request.scope,request.proposal);
    }else turn.status='No edit returned. The source is unchanged.';
    render();persist();
  }));
  events.catch(()=>{});
  $('ai-form').onsubmit=async e=>{
    e.preventDefault();
    const question=questionBox.value.trim();
    if(!question||job||archived())return;
    if(!api){toast('ChatGPT is available in the desktop app');return;}
    if(!codex.canSend){codex.focus();return;}
    if(!active)newChat();
    const current=getCurrent();
    if(!current?.doc){toast('Open a document to start.');return;}
    const chat=active,id=crypto.randomUUID(),model=codex.model,session=codex.session,editing=mode==='work';
    const sel=selectionForWork();
    const scope=editing&&sel!==false?sourceScope(current,sel):null;
    if(editing&&!scope){
      toast(sel===false||sel?'Select the source again. If the selection is long, select a shorter passage.':'For large documents, select the LaTeX you want to edit.');return;
    }
    const turn={question,answer:'',mode,provider:'codex',codexSession:session,status:''};
    const history=editing?[]:chat.turns.filter(t=>t?.answer&&t.mode!=='work'&&t.provider==='codex'&&
      t.codexSession===session&&t.status==='Done').slice(-10).map(t=>({question:t.question,answer:t.answer}));
    const selection=chat.selection?.text||'';
    const payload={id,question,model,session,...(editing?workBody(scope):{context:selection?'':current.doc.toString(),selection,history})};
    const request={id,chat,turn,mode,scope,stopping:false,discarded:false,proposal:null};
    chat.turns.push(turn);job=request;questionBox.value='';render(true);
    try{await events;await (editing?codex.work(payload):codex.ask(payload));}
    catch(error){
      if(job!==request)return;
      job=null;turn.status=request.discarded?'Stopped':error.message;
      if(chat===active&&!questionBox.value){questionBox.value=question;void codex.refresh();}
      render();persist();
    }
  };
  questionBox.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('ai-form').requestSubmit();}};
  questionBox.oninput=()=>{$('ai-send').disabled=!!job||archived()||!codex.canSend||!questionBox.value.trim();};
  modes.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)||$('ai-work-mode').disabled)return;
    e.preventDefault();setMode(e.key==='Home'?'ask':e.key==='End'?'work':mode==='ask'?'work':'ask');
    $(mode==='ask'?'ai-ask-mode':'ai-work-mode').focus();
  };
  $('ai-copy').onclick=()=>api?.copyText(active?.turns.at(-1)?.answer||'').then(()=>toast('Response copied')).catch(e=>toast(e.message));
  $('ai-stop').onclick=()=>void cancel();
  $('ai-new').onclick=()=>{newChat();focusEntry();};
  $('ai-history-toggle').onclick=()=>{setHistory(!showingHistory);locate();if(!showingHistory)focusEntry();};
  $('ai-toggle').onclick=()=>void open();$('ai-close').onclick=close;
  function showSettings(show){
    if(showingHistory)setHistory(false);
    settingsOpen=show;updateComposer();locate();
    if(show){if(!codex.focus())gear.focus();}else focusEntry();
  }
  // The dialog and the quick model picker share one live connection.
  const connection=$('codex-settings');
  let session,model;
  const snapshotModel=()=>{session=codex.session;model=codex.model;};
  preferences.register({
    pages:['chatgpt'],
    begin:snapshotModel,
    enter(){
      if(settingsOpen)showSettings(false);
      codex.closeChoices();
      $('settings-account').append(connection);connection.hidden=false;
      gear.setAttribute('aria-expanded','true');
      void codex.refresh();
    },
    leave(){
      codex.closeChoices();heading.after(connection);updateComposer();
    },
    dirty:()=>!!codex.session&&codex.model!==(session===codex.session?model:''),
    apply:snapshotModel,
    end(){
      const previous=session===codex.session?model:'';
      if(previous!==codex.model)codex.restoreModel(previous);
    },
  });
  $('codex-model').addEventListener('change',preferences.refresh);
  gear.onclick=()=>preferences.open('chatgpt',()=>{if(!panel.hidden)focusEntry();});
  currentModel.onclick=()=>showSettings(true);
  $('ai-selection').ontoggle=()=>{if(!panel.hidden)locate();};
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||e.defaultPrevented||panel.hidden||document.querySelector('dialog[open]'))return;
    e.preventDefault();
    if(settingsOpen)showSettings(false);
    else if(showingHistory){setHistory(false);focusEntry();}
    else close();
  });
  $('ai-answer').addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault();});
  window.addEventListener('resize',()=>{if(!panel.hidden)locate();});
  render();
  return{open,suspendForSettings(){
    // Do not leave an occluded composer in the tab order. Closing a surface
    // must not wipe its unsent question, existing selection, or running turn.
    if(!panel.hidden){suspendedForSettings=true;close();}
  },documentChanged(){if(!panel.hidden&&!frame)frame=requestAnimationFrame(()=>render());}};
}
