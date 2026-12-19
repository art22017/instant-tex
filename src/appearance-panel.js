import {chooseTheme, editorFonts, normalizeAppearance, normalizeCustomPalette, onColour, palettes, previewFonts, resolveAppearancePaint, resolveDiagnosticInk, resolvePalette, resolveInstantInk, scrollMaterial, serializedSaver} from './appearance.js';
import {icon} from './icons.js';
import {mountUtilityChoice} from './utility-choice.js';
import {typographySample} from './appearance-sample.js';

export function mountAppearance({settings, api, toast, onChange, preferences, typographySource=()=>null}) {
  const $ = id => document.getElementById(id), root = document.documentElement;
  const panel = $('settings-dialog');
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
      listMaxHeight:372,decorateOption:decorateTheme,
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
  const ranges=[['editor-weight','editorWeight'],['appearance-grain','grain'],['appearance-frost','frost'],['instant-scale','previewZoom']]
    .map(([id,key])=>({field:$(id),key}));
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const solidQuery=matchMedia('(forced-colors: active), (prefers-reduced-transparency: reduce)');
  const glassSupported=(CSS.supports('backdrop-filter','blur(1px)')||CSS.supports('-webkit-backdrop-filter','blur(1px)')) &&
    (CSS.supports('mask-image','linear-gradient(black,transparent)')||CSS.supports('-webkit-mask-image','linear-gradient(black,transparent)'));

  const save = serializedSaver(value => api?.saveAppearance?.(value),
    () => toast('Could not save appearance settings'));
  let caption = '', baseline=null;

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
        ['appearance-frost','frost'],['appearance-grain','grain'],['appearance-motion','motion'],['instant-scale','previewZoom']]) $(id).value = settings[key];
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
    $('instant-scale-value').value=settings.previewZoom+'%';
    $('glass-state').textContent=solidQuery.matches?'Transparency is disabled by the system.':!glassSupported?'Glass effects are unavailable on this device.':
      settings.frost?'Blur and grain fade out at the lower edge of the title bar.':'The title bar is opaque when frost is off.';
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
  // Paint changes immediately, but save only at the dialog's Apply boundary.
  // Ctrl+wheel and toolbar actions outside Settings still save as usual.
  const fields={
    appearance:['theme','customPalette'],window:['frost','grain','motion'],
    fonts:['editorFont','editorSize','previewFont','previewSize','editorWeight'],
    instant:['instantMeasure','previewZoom'],
  };
  const modified=key=>!!baseline&&fields[key]?.some(name=>JSON.stringify(settings[name])!==JSON.stringify(baseline[name]));
  function commit(){
    if(baseline)preferences.refresh();
    else void save(settings);
  }
  preferences.register({
    pages:Object.keys(fields),modified,
    dirty:()=>Object.keys(fields).some(modified),
    begin(){
      baseline=normalizeAppearance(settings);
      const sample=typographySample(typographySource());
      $('appearance-proof-source').textContent=sample.source;
      $('appearance-proof-render').innerHTML=sample.html;
      $('appearance-proof-origin').textContent=sample.origin;
    },
    leave(){for(const choice of choices)choice.close();},
    reset(page){
      const defaults=normalizeAppearance({customPalette:settings.customPalette});
      for(const field of fields[page])settings[field]=defaults[field];
      paint();
    },
    async apply(){
      if(await save(settings)===false)throw Error('Could not save appearance settings.');
      baseline=normalizeAppearance(settings);
    },
    end(){
      if(Object.keys(fields).some(modified)){Object.assign(settings,baseline);paint();}
      baseline=null;
    },
  });
  $('theme-preset').addEventListener('change', e => {
    chooseTheme(settings, e.currentTarget.value, darkQuery.matches); paint(); commit();
  });
  for (const field of panel.querySelectorAll('[data-palette]')) {
    const edit = () => {
      settings.customPalette = normalizeCustomPalette({...settings.customPalette,[field.dataset.palette]:field.value});
      paint({syncInputs:false});preferences.refresh();
    };
    field.addEventListener('input', edit);
    field.addEventListener('change', () => { edit(); commit(); });
  }
  for (const [id, key] of [['editor-font','editorFont'],['preview-font','previewFont'],['appearance-motion','motion'],['instant-measure','instantMeasure']]) {
    $(id).addEventListener('change', e => { settings[key] = e.currentTarget.value; paint(); commit(); });
  }
  for (const {field,key} of ranges) {
    const edit = () => { settings[key] = field.valueAsNumber; paint({syncInputs:false});preferences.refresh(); };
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
        paint({syncInputs:false});preferences.refresh();
      }
    });
    field.addEventListener('change', () => apply(field.valueAsNumber));
    for(const {button,delta} of steps)button.addEventListener('click',()=>{
      if(button.getAttribute('aria-disabled')==='true')return;
      apply(settings[key]+delta);
    });
  }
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
  return {setZoom};
}
