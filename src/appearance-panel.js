import {chooseTheme, editorFonts, normalizeAppearance, normalizeCustomPalette, onColour, palettes, previewFonts, resolveAppearancePaint, resolveDiagnosticInk, resolvePalette, resolveInstantInk, scrollMaterial, serializedSaver} from './appearance.js';
import {icon} from './icons.js';
import {mountUtilityChoice} from './utility-choice.js';
import {typographySample} from './appearance-sample.js';

export function mountAppearance({settings, api, toast, onChange, beforeOpen=()=>{}, typographySource=()=>null}) {
  const $ = id => document.getElementById(id), root = document.documentElement;
  const panel = $('appearance-options'), toggle = $('appearance-toggle'), workspace=$('workspace');
  const settingsScroll=panel.querySelector('.appearance-settings');
  // Keep the dock and its anchored choices outside the titlebar's clipping
  // and native drag region.
  document.body.append(panel);
  const opener=()=>toggle.getClientRects().length?toggle:($('it-file-toggle')||toggle);
  const tabs=[...panel.querySelectorAll('.appearance-sections [role=tab]')];
  let selectedTab=tabs[0];
  const rail=()=>document.body.dataset.appearancePlacement==='rail';
  function reflectSections(){
    const stacked=rail();
    panel.querySelector('.appearance-sections').hidden=stacked;
    for(const tab of tabs){
      const selected=tab===selectedTab,page=$(tab.getAttribute('aria-controls'));
      tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
      page.hidden=!stacked&&!selected;page.setAttribute('role',stacked?'region':'tabpanel');
      page.setAttribute('aria-labelledby',stacked?page.querySelector('h3').id:tab.id);
    }
  }
  function selectTab(next,focus=false){
    if(!next)return;
    for(const choice of choices)choice.close();
    selectedTab=next;reflectSections();
    settingsScroll.scrollTop=0;
    if(focus)next.focus({preventScroll:true});
  }
  for(const [index,tab] of tabs.entries()){
    tab.onclick=()=>selectTab(tab);
    tab.onkeydown=event=>{
      const target=({ArrowRight:(index+1)%tabs.length,ArrowLeft:(index-1+tabs.length)%tabs.length,Home:0,End:tabs.length-1})[event.key];
      if(target===undefined)return;event.preventDefault();selectTab(tabs[target],true);
    };
  }
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const liveSwatches=new Map();
  function paintSwatch(swatch,preset){
    swatch.style.setProperty('--swatch-matte',preset.code);
    swatch.style.setProperty('--swatch-accent',preset.accent);
  }
  const decorateTheme=(option,row)=>{
    const swatch=document.createElement('span'),preset=Object.hasOwn(palettes,option.value)?palettes[option.value]:null;
    swatch.className='appearance-swatch';swatch.setAttribute('aria-hidden','true');
    swatch.dataset.scheme=option.value;
    if(!preset){
      liveSwatches.set(option.value,swatch);
      const text=option.value==='system'?'Follows system light or dark':'Use your own colors';
      // Visible row label and accessible name are identical. Supplemental
      // context is a description, never an unlabeled second action.
      row.setAttribute('aria-description',text);return swatch;
    }
    paintSwatch(swatch,preset);
    return swatch;
  };
  const choices=['theme-preset','instant-measure','editor-font','preview-font','appearance-motion'].map(id=>{
    const select=$(id),fonts=id==='editor-font'?editorFonts:id==='preview-font'?previewFonts:null;
    const choice=mountUtilityChoice(select,id==='theme-preset'?{
      inline:true,decorateOption:decorateTheme,keepOpenOnPointer:option=>option.value!=='custom',
    }:{
      listMinWidth:fonts?200:156,
      decorateOption:fonts?(option,row)=>{row.style.fontFamily=fonts[option.value];}:null,
    });
    if(select.title)choice.trigger.title=select.title;
    return choice;
  });
  const selectedSwatch=document.createElement('span');
  selectedSwatch.className='appearance-swatch';selectedSwatch.setAttribute('aria-hidden','true');
  choices[0].trigger.prepend(selectedSwatch);
  const sizes=[['editor-size','editorSize'],['preview-size','previewSize']].map(([id,key])=>{
    const field=$(id),min=Number(field.min),max=Number(field.max);
    const steps=Array.from(field.closest('.appearance-size').querySelectorAll('[data-size-step]'),
      button=>({button,delta:Number(button.dataset.sizeStep)}));
    return {field,key,min,max,steps};
  });
  const ranges=[['editor-weight','editorWeight'],['appearance-grain','grain'],['appearance-frost','frost']]
    .map(([id,key])=>({field:$(id),key}));
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const solidQuery=matchMedia('(forced-colors: active), (prefers-reduced-transparency: reduce)');
  const glassSupported=(CSS.supports('backdrop-filter','blur(1px)')||CSS.supports('-webkit-backdrop-filter','blur(1px)')) &&
    (CSS.supports('mask-image','linear-gradient(black,transparent)')||CSS.supports('-webkit-mask-image','linear-gradient(black,transparent)'));

  const save = serializedSaver(value => api?.saveAppearance?.(value),
    () => toast('Could not save appearance settings'));
  let caption = '', returnFocus=null;
  const usable=node=>node?.isConnected && node!==document.body && !node.disabled && !node.closest('[hidden],[inert]') && !!node.getClientRects().length;

  function paint({syncInputs = true} = {}) {
    const {workspace:p,panels,requested,adjusted,syntax}=resolveAppearancePaint(settings,darkQuery.matches);
    root.dataset.theme = p.dark ? 'dark' : 'light';
    root.classList.toggle('it-native-glass',glassSupported&&!solidQuery.matches&&settings.frost>0);
    root.dataset.appearance = settings.theme;
    panel.style.setProperty('--utility-focus',settings.theme==='custom'?onColour(panels.surface):'');
    root.dataset.instantMeasure = settings.instantMeasure;
    $('instant-width-note').hidden=settings.instantMeasure!=='print';
    const documentInk=resolveInstantInk(p),viewport=$('preview-scroll');
    for(const [role,colour] of Object.entries(documentInk))viewport.style.setProperty('--instant-'+role,colour);
    for(const [role,colour] of Object.entries(resolveDiagnosticInk(panels.surface)))
      root.style.setProperty('--panel-problem-'+role,colour);
    for(const [role,colour] of Object.entries(scrollMaterial(p.code,p.ink)))root.style.setProperty('--desk-scroll-'+role,colour);
    root.dataset.motion = settings.motion === 'reduced' || motionQuery.matches ? 'reduced' : 'normal';
    for (const [key, value] of Object.entries(p)) {
      if (key !== 'dark' && key !== 'page') root.style.setProperty('--' + key.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), value);
    }
    const properties = {
      'on-accent': onColour(p.accent),
      'workspace-ink':p.ink, 'workspace-accent':p.accent,
      'panel-surface':panels.surface,
      'panel-ink':panels.ink, 'panel-muted':panels.muted, 'panel-accent':panels.accent,
      'panel-border':panels.border, 'panel-hover':panels.hover, 'panel-selected':panels.selected,
      'panel-on-accent':onColour(panels.accent), 'panel-color-scheme':panels.dark?'dark':'light',
      'editor-font': editorFonts[settings.editorFont], 'preview-font': previewFonts[settings.previewFont],
      'editor-size': settings.editorSize + 'px', 'editor-weight': settings.editorWeight,
      'preview-size': settings.previewSize + 'px',
      'it-glass-blur': (settings.frost * .45).toFixed(1)+'px',
      // Quiet working settings, with the same deliberate coarse end of the slider.
      'it-glass-grain': (Math.pow(settings.grain/100,1.08)).toFixed(3),
    };
    for (const [name, value] of Object.entries(properties)) root.style.setProperty('--' + name, value);
    for (const [name,value] of [['--typeset-number',syntax?.number],['--typeset-math-fence',syntax?.fence]]) {
      if(value)root.style.setProperty(name,value);else root.style.removeProperty(name);
    }
    const captionPaint=settings.theme==='custom'?panels:p;
    const theme = captionPaint.surface + captionPaint.ink + captionPaint.border;
    if (api?.setWindowTheme && caption !== theme) {
      caption = theme;
      Promise.resolve(api.setWindowTheme({caption:captionPaint.surface,text:captionPaint.ink,border:captionPaint.border})).catch(() => {});
    }
    const themeButton = $('theme-toggle');
    const themeLabel = p.dark ? 'Switch to light theme' : 'Switch to dark theme';
    themeButton.innerHTML = icon(p.dark ? 'sun' : 'moon');
    themeButton.title = themeLabel; themeButton.setAttribute('aria-label', themeLabel);
    const custom = settings.theme === 'custom';
    $('custom-palette').hidden = !custom;
    $('appearance-contrast').hidden = !custom || !adjusted;
    if (syncInputs) {
      for (const [id, key] of [['theme-preset','theme'],['instant-measure','instantMeasure'],['editor-font','editorFont'],['preview-font','previewFont'],
        ['editor-size','editorSize'],['preview-size','previewSize'],['editor-weight','editorWeight'],
        ['appearance-frost','frost'],['appearance-grain','grain'],['appearance-motion','motion']]) $(id).value = settings[key];
    }
    if(custom)for(const field of panel.querySelectorAll('[data-palette]')){
      const want=requested[field.dataset.palette];
      if(want&&field.value.toLowerCase()!==want.toLowerCase())field.value=want;
    }
    $('editor-weight-label').value = settings.editorWeight;
    $('appearance-grain-value').value = settings.grain + '%'; $('appearance-frost-value').value = settings.frost + '%';
    for(const {field,key} of ranges) {
      const min=Number(field.min),max=Number(field.max);
      field.style.setProperty('--appearance-progress',`${100*(settings[key]-min)/(max-min)}%`);
      if(key!=='editorWeight')field.setAttribute('aria-valuetext',settings[key]+'%');
    }
    $('glass-state').value=solidQuery.matches?'System override':!glassSupported?'Not available':settings.frost?`Frost ${settings.frost}%`:'No frost';
    $('paper').style.zoom = settings.previewZoom / 100;
    $('paper').style.setProperty('--instant-zoom',settings.previewZoom / 100);
    $('zoom-label').textContent = settings.previewZoom + '%';
    for(const {key,min,max,steps} of sizes)for(const {button,delta} of steps)
      button.setAttribute('aria-disabled',String(delta<0?settings[key]<=min:settings[key]>=max));
    for(const choice of choices)choice.sync();
    selectedSwatch.dataset.scheme=settings.theme;paintSwatch(selectedSwatch,requested);
    const systemSwatch=liveSwatches.get('system'),customSwatch=liveSwatches.get('custom');
    if(systemSwatch)paintSwatch(systemSwatch,palettes[darkQuery.matches?'neutralDark':'neutralLight']);
    if(customSwatch)paintSwatch(customSwatch,custom||Object.keys(settings.customPalette).length?
      resolvePalette({...settings,theme:'custom'},darkQuery.matches):requested);
    onChange(p);
  }
  function commit() { return save(settings); }
  function measureDock() {
    if(panel.hidden)return;
    const preview=workspace.querySelector('.preview-panel'),width=preview.getBoundingClientRect().width;
    const available=window.innerWidth-workspace.getBoundingClientRect().left;
    // Large desktop: a persistent inspector beside both documents. Laptop
    // split: a short shelf beneath Instant only, so neither text measure is
    // squeezed. A tiny portrait viewport (or intentionally very thin split)
    // gets a shallow, full-width tray instead of an unusably narrow field.
    const single=workspace.matches('.writing-only,.preview-only');
    const placement=available>=1040||(single&&available>=720)?'rail':(available>=630&&width>=278&&!single?'shelf':'sheet');
    if(document.body.dataset.appearancePlacement!==placement){
      const current=tabs.find(tab=>$(tab.getAttribute('aria-controls')).contains(document.activeElement));
      if(current)selectedTab=current;
      const tabHadFocus=tabs.includes(document.activeElement);
      document.body.dataset.appearancePlacement=placement;
      reflectSections();
      // A focused compact category tab disappears in stacked desktop mode.
      if(placement==='rail'&&tabHadFocus)$('appearance-heading').focus({preventScroll:true});
    }
    if(placement==='shelf')panel.style.setProperty('--appearance-split-width',width+'px');
    panel.toggleAttribute('data-wide-heading',(placement==='sheet'?available:width)>=326);
  }
  const geometry=new ResizeObserver(measureDock);
  geometry.observe(workspace);geometry.observe(workspace.querySelector('.preview-panel'));
  window.addEventListener('resize',measureDock);
  new MutationObserver(measureDock).observe(workspace,{attributes:true,attributeFilter:['class']});
  function open() {
    beforeOpen();
    returnFocus=usable(document.activeElement)?document.activeElement:opener();
    const sample=typographySample(typographySource());
    $('appearance-proof-source').textContent=sample.source;
    $('appearance-proof-render').innerHTML=sample.html;
    $('appearance-proof-origin').textContent=sample.origin;
    panel.hidden = false; selectTab(tabs[0]); toggle.setAttribute('aria-expanded', 'true');
    measureDock(); $('appearance-heading').focus({preventScroll:true});
  }
  function close(restoreFocus = false) {
    if (panel.hidden) return;
    for(const choice of choices)choice.close();
    panel.hidden = true; toggle.setAttribute('aria-expanded', 'false');
    delete document.body.dataset.appearancePlacement;
    const destination=usable(returnFocus)?returnFocus:opener();returnFocus=null;
    if (restoreFocus) destination.focus({preventScroll:true});
  }
  toggle.addEventListener('click', () => panel.hidden ? open() : close(true));
  $('appearance-close').addEventListener('click', () => close(true));
  let finishingCompanionEscape=false;
  // Interaction with either document is still allowed while the dock is up.
  // Another toolbar surface, native dialog, or menu dismisses it as before.
  const outside = target => target instanceof Node && !panel.contains(target) && !workspace.contains(target) && !toggle.contains(target) && !target.closest?.('#tool-strip [data-tool=settings]');
  document.addEventListener('pointerdown', event => { if (outside(event.target)) close(); }, true);
  document.addEventListener('focusin', event => {
    if(panel.hidden)return;
    if(outside(event.target)){if(!finishingCompanionEscape)close();}
    else if(workspace.contains(event.target)&&usable(event.target))returnFocus=event.target;
  },true);
  document.addEventListener('keydown', event => {
    if(panel.hidden||event.key!=='Escape'||event.isComposing)return;
    if(event.target.closest?.('#workspace-pdf-page-text,#problems-panel')){
      // Closing PDF page text can restore focus to the View button. That
      // return is not a request to dismiss a second, unrelated surface.
      // Native key events perform a microtask checkpoint between listeners.
      finishingCompanionEscape=true;setTimeout(()=>{finishingCompanionEscape=false;},0);return;
    }
    const inSettings=panel.contains(event.target),onToolbar=!!event.target.closest?.('header.toolbar');
    if((!inSettings&&!onToolbar)||choices.some(choice=>choice.isOpen()))return;
    event.preventDefault(); event.stopPropagation(); close(true);
  }, true);
  // The surface is non-modal: Tab after the last item returns to the toolbar
  // in source order, rather than falling off a portaled control into the body.
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const fields = Array.from(panel.querySelectorAll('button:not([disabled]), input:not([disabled]), [role="combobox"][tabindex="0"], summary'))
      .filter(el => {
        // Chromium can retain range geometry inside collapsed details. Those
        // fields are not stops in the browser's real Tab order.
        if(el.tabIndex<0||el.closest('[hidden],[inert]'))return false;
        const collapsed=el.closest('details:not([open])');
        return el.getClientRects().length&&(!collapsed||(el.localName==='summary'&&el.parentElement===collapsed));
      });
    if (event.shiftKey && event.target === fields[0]) { event.preventDefault(); close(true); }
    else if (!event.shiftKey && event.target === fields.at(-1)) {
      event.preventDefault(); close(true);
      const controls = Array.from(document.querySelectorAll('.toolbar button:not([disabled]), .toolbar [tabindex="0"]'))
        .filter(el => el.getClientRects().length);
      controls[controls.indexOf(opener()) + 1]?.focus({preventScroll:true});
    }
  });

  $('theme-preset').addEventListener('change', e => {
    chooseTheme(settings, e.currentTarget.value, darkQuery.matches); paint(); measureDock(); commit();
  });
  for (const field of panel.querySelectorAll('[data-palette]')) {
    const edit = () => {
      settings.customPalette = normalizeCustomPalette({...settings.customPalette,[field.dataset.palette]:field.value});
      paint({syncInputs:false});
    };
    field.addEventListener('input', edit);
    field.addEventListener('change', () => { edit(); commit(); });
  }
  for (const [id, key] of [['editor-font','editorFont'],['preview-font','previewFont'],['appearance-motion','motion'],['instant-measure','instantMeasure']]) {
    $(id).addEventListener('change', e => { settings[key] = e.currentTarget.value; paint(); commit(); });
  }
  for (const {field,key} of ranges) {
    const edit = () => { settings[key] = field.valueAsNumber; paint({syncInputs:false}); };
    field.addEventListener('input',edit);
    field.addEventListener('change',() => { edit(); commit(); });
  }
  for (const {field,key,min,max,steps} of sizes) {
    const apply=value=>{
      if(Number.isFinite(value))settings[key]=Math.max(min,Math.min(max,Math.round(value)));
      paint();commit();
    };
    field.addEventListener('input', () => {
      if (field.validity.valid && Number.isFinite(field.valueAsNumber)) {
        settings[key] = field.valueAsNumber;
        paint({syncInputs:false});
      }
    });
    field.addEventListener('change', () => apply(field.valueAsNumber));
    for(const {button,delta} of steps)button.addEventListener('click',()=>{
      if(button.getAttribute('aria-disabled')==='true')return;
      apply(settings[key]+delta);
    });
  }
  $('appearance-reset').addEventListener('click', () => {
    // Reset the experience, not the custom scheme the person has created.
    Object.assign(settings, normalizeAppearance({customPalette:settings.customPalette}));
    paint(); measureDock(); commit();
  });
  $('theme-toggle').addEventListener('click', () => {
    const dark=resolvePalette(settings,darkQuery.matches).dark,neutral=['system','neutralLight','neutralDark'].includes(settings.theme);
    chooseTheme(settings,neutral?(dark?'neutralLight':'neutralDark'):(dark?'light':'dark'));
    paint(); commit();
  });
  for (const media of [darkQuery, motionQuery, solidQuery]) {
    const listener = () => paint();
    if (media.addEventListener) media.addEventListener('change', listener); else media.addListener(listener);
  }
  function setZoom(delta) {
    settings.previewZoom = Math.max(50, Math.min(250, settings.previewZoom + delta));
    paint(); commit();
  }
  for (const [id, key] of [['editor','editorSize'],['preview-scroll','previewZoom']]) {
    $(id).addEventListener('wheel', event => {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault(); event.stopPropagation();
      const delta = event.deltaY < 0 ? 1 : -1;
      if (key === 'previewZoom') setZoom(delta * 10);
      else { settings.editorSize = Math.max(9, Math.min(40, settings.editorSize + delta)); paint(); commit(); }
    }, {passive:false,capture:true});
  }
  paint();
  return {setZoom, close};
}
