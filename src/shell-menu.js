// Menu buttons own only the keyboard while their menu is open. Dialogs and the
// editor keep their native Escape, Tab and editing shortcuts at all other times.
export function setupShellMenus(document, {fileTrigger, fileMenu, exportTrigger, exportMenu, workspaceSection, layoutTrigger, layoutMenu, prepareFile, buildFromChrome}) {
  const win = document.defaultView;
  const menus = [
    {trigger: fileTrigger, panel: fileMenu, prepare: prepareFile},
    {trigger: exportTrigger, panel: exportMenu},
    ...(layoutTrigger&&layoutMenu?[{trigger:layoutTrigger,panel:layoutMenu}]:[]),
  ];
  let active=null,returnTo=null,returnFallback=null,search='',searchTime=0;
  let pageKey='home',returnViaHome=false;
  const main=menus[0],pages=new Map([...fileMenu.querySelectorAll('[data-menu-page]')].map(page=>[page.dataset.menuPage,page]));
  const flyoutWidth=276;
  fileMenu.style.setProperty('--flyout-width',flyoutWidth+'px');
  let hoverTimer;
  const cancelHover=()=>win.clearTimeout(hoverTimer);
  const focusable = node => node?.isConnected && node!==document.body && node!==document.documentElement && !node.disabled && !node.closest('[hidden],[inert]') && node.getClientRects().length;
  // The original focus can live inside a non-modal panel that closes when we
  // enter File. In that case return to its visible opener, not a hidden field.
  const openerFor = node => [...document.querySelectorAll('button[aria-controls]')].find(button =>
    button.getAttribute('aria-controls').split(/\s+/).some(id => document.getElementById(id)?.contains(node)));
  const pageOpener=key=>fileMenu.querySelector('[data-menu-open="'+key+'"]');
  const buttons = menu => [...(menu===main?pages.get(pageKey):menu.panel).querySelectorAll('button')].filter(b => !b.hidden && !b.disabled && !b.closest('[hidden]'));
  const keyText=button=>(button.dataset.label||button.textContent).trim().toLocaleLowerCase('en');
  function close(focus = false, immediate = false) {
    cancelHover();
    if (!active) return;
    const menu = active;
    active = null; search = '';
    // Closed menus stop participating immediately, even when CSS retains an
    // outgoing paint. The old row must never take focus or a pointer event.
    menu.panel.setAttribute('inert','');
    menu.panel.toggleAttribute('data-immediate-close', immediate);
    menu.panel.hidden = true;
    menu.trigger.setAttribute('aria-expanded', 'false');
    if (focus) (focusable(returnTo) ? returnTo : focusable(returnFallback) ? returnFallback : menu.trigger).focus({preventScroll: true});
    returnTo = null; returnFallback = null;
  }
  function place() {
    if (!active) return;
    const {trigger, panel} = active, rect = trigger.getBoundingClientRect(), gap = 6;
    // The leading Main button covers the source gutter from the same x.
    // Begin below the title seam, never across the titlebar next to the mark.
    const below=trigger===fileTrigger?(trigger.closest('header')?.getBoundingClientRect().bottom??rect.bottom)+2:
      rect.bottom+(trigger===exportTrigger?6:4);
    const available=win.innerHeight-below-gap;
    if(panel===fileMenu)panel.style.setProperty('--main-menu-room',`${Math.max(40,available)}px`);
    panel.style.maxBlockSize=available>=40?`${available}px`:'';
    const anchor=trigger===fileTrigger?rect.left:rect.right-panel.offsetWidth;
    panel.style.left = `${Math.max(gap, Math.min(anchor, win.innerWidth - panel.offsetWidth - gap))}px`;
    panel.style.top = `${Math.min(below, Math.max(gap, win.innerHeight - panel.offsetHeight - gap))}px`;
    if(panel===fileMenu&&returnViaHome&&pageKey!=='home'){
      const page=pages.get(pageKey),opener=pageOpener(pageKey),box=fileMenu.getBoundingClientRect();
      // A desktop child opens at the actual command, not back at the title bar.
      // When a second column cannot fit, expand directly below that same row.
      const fly=win.innerWidth-box.right>=flyoutWidth+gap,focused=docFocus(page);
      if(fly&&page.parentElement!==fileMenu)fileMenu.append(page);
      if(!fly&&page.previousElementSibling!==opener)opener.after(page);
      page.dataset.branch=fly?'flyout':'inline';
      if(fly){
        const y=opener.getBoundingClientRect().top-6;
        page.style.top=`${Math.max(gap,Math.min(y,win.innerHeight-gap-page.offsetHeight))-box.top}px`;
      }else page.style.removeProperty('top');
      if(focused&&document.activeElement!==focused)focused.focus({preventScroll:true});
    }
  }
  function docFocus(page){return page.contains(document.activeElement)?document.activeElement:null;}
  function focusItem(item) {
    item.focus({preventScroll:true});
    item.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function setPage(key,child=false) {
    if(!pages.has(key))return;
    pageKey=key;search='';
    returnViaHome=child&&key!=='home';
    for(const [id,p] of pages){
      if(p.dataset.branch){if(p.parentElement!==fileMenu)fileMenu.append(p);delete p.dataset.branch;p.style.removeProperty('top');}
      p.hidden=id!==key&&!(returnViaHome&&id==='home');
      const back=p.querySelector(':scope > [data-menu-back]');
      if(back){back.hidden=returnViaHome&&id===key;p.setAttribute('role',back.hidden?'menu':'group');}
    }
    for(const button of fileMenu.querySelectorAll('[data-menu-open]'))button.setAttribute('aria-expanded',String(button.dataset.menuOpen===key));
    fileMenu.scrollTop=0;
  }
  function pageAction(key, pointer=false, target=null) {
    cancelHover();
    const previous=pageKey;
    setPage(key,true);place();
    if(pointer){fileMenu.focus({preventScroll:true});return;}
    target??=key==='home'?fileMenu.querySelector('[data-menu-open="'+previous+'"]'):
      buttons(main).find(button=>!button.hasAttribute('data-menu-back'));
    if(target)focusItem(target);else fileMenu.focus({preventScroll:true});
  }
  // Keep the open branch still during a diagonal move into its child. Inline
  // branches on narrow windows expand only on explicit activation.
  fileMenu.addEventListener('pointerover',event=>{
    if(event.pointerType!=='mouse'||active!==main)return;
    const item=event.target.closest('button');
    if(item?.contains(event.relatedTarget))return;
    cancelHover();
    if(!item||item.disabled||item.closest('[data-menu-page]')!==pages.get('home'))return;
    const key=item.dataset.menuOpen||'home';
    if(key===pageKey||win.innerWidth-fileMenu.getBoundingClientRect().right<flyoutWidth+6)return;
    hoverTimer=win.setTimeout(()=>{
      if(active===main&&item.matches(':hover'))pageAction(key,true);
    },pageKey==='home'?185:270);
  });
  fileMenu.addEventListener('pointerleave',cancelHover);
  fileMenu.addEventListener('pointerdown',cancelHover);
  fileMenu.addEventListener('keydown',cancelHover,true);
  function open(menu, {last=false, invoker=menu.trigger, section=null, pointer=false} = {}) {
    if (menu.trigger.disabled) return;
    close(false, true);
    menu.prepare?.(); active = menu; returnTo = invoker; returnFallback = openerFor(invoker);
    if(menu===main){setPage(section?.dataset.menuPage||'home');pages.get('home').scrollTop=0;}
    menu.panel.removeAttribute('inert');
    menu.panel.removeAttribute('data-immediate-close');
    menu.panel.hidden = false; menu.trigger.setAttribute('aria-expanded', 'true');
    place();
    // Pointer use does not imply a preferred command. Keep the opener in
    // focus until the person enters the menu; keyboard opens still land on a row.
    if(pointer){menu.panel.scrollTop=0;menu.trigger.focus({preventScroll:true});return;}
    const items = buttons(menu);
    const first = section && items.find(item=>section.contains(item)&&!item.hasAttribute('data-menu-back'));
    const target=first || items[last ? items.length - 1 : 0];
    if(target)focusItem(target);
    else menu.trigger.focus({preventScroll:true});
  }
  for (const menu of menus) {
    menu.trigger.setAttribute('aria-haspopup', 'menu');
    menu.trigger.setAttribute('aria-controls', menu.panel.id);
    menu.trigger.setAttribute('aria-expanded', 'false');
    menu.panel.classList.add('it-shell-menu');
    menu.panel.setAttribute('role', 'menu');
    menu.panel.setAttribute('aria-labelledby', menu.trigger.id);
    menu.panel.setAttribute('inert','');
    menu.panel.hidden = true;
    for (const button of menu.panel.querySelectorAll('button')) {
      if (!button.hasAttribute('role')) button.setAttribute('role', 'menuitem');
      button.tabIndex = -1;
    }
    // Portals are not clipped by the glass toolbar, tab scrolling or small windows.
    document.body.append(menu.panel);
    menu.trigger.onclick = event => active === menu ? close(true) : open(menu,{pointer:event.detail>0});
    menu.trigger.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); if(active!==menu)open(menu,{last:event.key==='ArrowUp'});
      }
    });
    // Restore focus before executing commands that open an OS file picker or
    // a DOM dialog; native dialog focus restoration then has a real target.
    menu.panel.addEventListener('click', event => {
      const item = event.target.closest('button');
      // A command can replace this menu with a new surface in the same frame.
      // Do not leave an opaque, taller menu behind the new panel or dialog.
      if(!item||item.disabled)return;
      if(menu===main&&(item.hasAttribute('data-menu-open')||item.hasAttribute('data-menu-back'))){
        event.preventDefault();event.stopPropagation();
        pageAction(item.dataset.menuOpen===pageKey?'home':item.dataset.menuOpen||'home',event.detail>0);return;
      }
      close(true,true);
    }, true);
  }
  document.addEventListener('pointerdown', event => {
    if (active && !active.panel.contains(event.target) && !active.trigger.contains(event.target)) close();
  }, true);
  document.addEventListener('focusin', event => {
    if (active && !active.panel.contains(event.target) && !active.trigger.contains(event.target)) close();
  });
  // A global command can open a dialog before a document-capture shortcut
  // otherwise has a chance to restore focus. Close our menu first, then let
  // the existing command execute exactly once against its normal owner.
  win.addEventListener('keydown', event => {
    if(event.defaultPrevented||event.isComposing)return;
    const toolbarTarget=event.target?.closest?.('header.toolbar.it-shell');
    if((active||toolbarTarget)&&event.key==='F5'&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.repeat&&event.keyCode!==229&&buildFromChrome&&!document.querySelector('dialog[open]')){
      // A focused workbench button (or now-hidden menu row) isn't part of
      // either document pane. Route F5 once, through the same safe entry.
      event.preventDefault();event.stopImmediatePropagation();if(active)close(true,true);buildFromChrome();return;
    }
    if(!active)return;
    if(event.altKey){if(['Digit1','Digit6','Digit7'].includes(event.code))close(true,true);return;}
    if (event.key === 'F1' || ((event.ctrlKey || event.metaKey) &&
        ['KeyN','KeyT','KeyO','KeyS','KeyF','Tab'].includes(event.code))) close(true,true);
  }, true);
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const toggleFile = !event.repeat && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      ((event.key === 'F10' && !event.altKey) || (event.altKey && event.code === 'KeyF'));
    const toggleView=workspaceSection && !event.repeat && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code==='KeyV';
    const toggleLayout=menus[2] && !event.repeat && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code==='KeyL';
    if (toggleFile || toggleView || toggleLayout) {
      event.preventDefault(); event.stopImmediatePropagation();
      const target=toggleLayout?menus[2]:menus[0];
      if (active===target&&(!toggleView||pageKey===workspaceSection?.dataset.menuPage)) close(true);
      else open(target,{invoker:returnTo||document.activeElement,section:toggleView?workspaceSection:null});
      return;
    }
    if (!active) return;
    const current=document.activeElement,withinMain=active===main;
    if(withinMain&&event.key==='ArrowRight'&&current?.dataset?.menuOpen){
      event.preventDefault();event.stopImmediatePropagation();pageAction(current.dataset.menuOpen);return;
    }
    if(withinMain&&pageKey!=='home'&&(event.key==='ArrowLeft'||event.key==='Escape'&&returnViaHome)){
      event.preventDefault();event.stopImmediatePropagation();pageAction('home');return;
    }
    if(event.key==='Escape'){
      event.preventDefault();event.stopImmediatePropagation();close(true);return;
    }
    if (event.key === 'Tab') {
      const trigger = active.trigger;
      if((document.activeElement===trigger||withinMain&&document.activeElement===fileMenu)&&!event.shiftKey&&!event.altKey&&!event.ctrlKey&&!event.metaKey){
        const first=buttons(active).find(button=>!button.hasAttribute('data-menu-back'));
        if(first){event.preventDefault();event.stopImmediatePropagation();focusItem(first);return;}
      }
      close(); trigger.focus({preventScroll:true}); // native Tab proceeds in toolbar order
      return;
    }
    const items = buttons(active); if (!items.length) return;
    const index = items.indexOf(document.activeElement), n = items.length;
    let next;
    if (event.key === 'ArrowDown') next = index<0&&withinMain&&pageKey!=='home'?Math.max(0,items.findIndex(i=>!i.hasAttribute('data-menu-back'))):(index + 1 + n) % n;
    else if (event.key === 'ArrowUp') next = index<0 ? n-1 : (index - 1 + n) % n;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = n - 1;
    else if (event.key.length===1&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&
        (event.key!==' '||(search&&Date.now()-searchTime<650&&items.some(i=>keyText(i).startsWith(search+' '))))) {
      // A matched word separator belongs to the query, not to button activation.
      const now = Date.now(), key = event.key.toLocaleLowerCase('en');
      const extending = search && now - searchTime < 650 && search !== key;
      search = extending ? search + key : key; searchTime = now;
      // A longer prefix narrows the current match. A fresh or repeated key
      // still cycles forward, which keeps equally prefixed items reachable.
      if (extending && index >= 0 && keyText(items[index]).startsWith(search)) next = index;
      else next = Array.from({length:n}, (_, i) => (index + i + 1) % n).find(i => keyText(items[i]).startsWith(search));
      // A typed command can be reached directly from Main without guessing a
      // category. Hidden/disabled leaf commands are never promoted to focus.
      if(next==null&&withinMain&&pageKey==='home'){
        const candidate=[...pages].filter(([key])=>key!=='home').flatMap(([key,page])=>
          [...page.querySelectorAll('button:not([data-menu-back]):not(:disabled)')].filter(button=>
            !button.hidden&&!button.parentElement.closest('[hidden]:not([data-menu-page])')&&keyText(button).startsWith(search)).map(button=>[key,button]))[0];
        if(candidate){
          event.preventDefault();event.stopImmediatePropagation();
          const query=search;pageAction(candidate[0],false,candidate[1]);search=query;return;
        }
      }
    } else return;
    event.preventDefault(); event.stopImmediatePropagation();
    if(next!=null)focusItem(items[next]);
  }, true);
  pages.get('home').addEventListener('scroll',()=>{if(active===main&&returnViaHome)place();},{passive:true});
  win.addEventListener('resize', place);
  win.addEventListener('blur', () => close());
}
