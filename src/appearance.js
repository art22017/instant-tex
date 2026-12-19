// This module is intentionally free of DOM/native dependencies. The editor and
// the Tauri preferences file use the same stable identifiers; CSS never comes
// from a saved setting.
const hex = /^#[0-9a-f]{6}$/i;
const channels = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
function mix(a, b, amount) {
  const av = channels(a), bv = channels(b);
  return '#' + av.map((v, i) => Math.round(v + (bv[i] - v) * amount).toString(16).padStart(2, '0')).join('');
}
export function luminance(colour) {
  const [r, g, b] = channels(colour).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
export function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
export function onColour(colour) {
  const preferred=contrast(colour,'#ffffff')>contrast(colour,'#101317')?'#ffffff':'#101317';
  return contrast(colour,preferred)>=4.5?preferred:'#000000';
}
function readable(colour,background) {
  if(contrast(colour,background)>=4.5)return colour;
  const pole=contrast('#ffffff',background)>contrast('#000000',background)?'#ffffff':'#000000';
  const target=Math.min(contrast(pole,background),4.6);
  let low=0,high=1;
  for(let n=0;n<12;n++){
    const m=(low+high)/2;
    if(contrast(mix(colour,pole,m),background)>=target)high=m;else low=m;
  }
  return mix(colour,pole,high);
}
function readableTint(base,tint,amount,foregrounds) {
  const allowed=colour=>foregrounds.every(fg=>contrast(fg,colour)>=4.5);
  if(allowed(mix(base,tint,amount)))return mix(base,tint,amount);
  let low=0,high=amount;
  for(let n=0;n<10;n++){
    const m=(low+high)/2;
    if(allowed(mix(base,tint,m)))low=m;else high=m;
  }
  return mix(base,tint,low);
}
// A persistent but quiet native scroll thumb: choose the weakest mixture
// that still clears 3:1 after CSS/RGB rounding, including in custom themes.
export function scrollMaterial(paper,ink) {
  const track=paper, foreground=contrast(ink,track)>=3.18?ink:onColour(track);
  let lo=0,hi=1;
  for(let n=0;n<10;n++){const m=(lo+hi)/2;if(contrast(mix(track,foreground,m),track)>=3.18)hi=m;else lo=m;}
  return {track,thumb:mix(track,foreground,hi),hover:mix(track,foreground,Math.min(1,hi+.10)),pressed:foreground};
}
function diagnosticInk(paper,shades) {
  const base=shades.reduce((best,next)=>contrast(next,paper)>contrast(best,paper)?next:best);
  if(contrast(base,paper)>=4.58)return base;
  // Keep the diagnostic hue until a custom workspace requires more contrast.
  const goal=contrast('#ffffff',paper)>contrast('#000000',paper)?'#ffffff':'#000000';
  for(let n=1;n<16;n++){const hue=mix(base,goal,n/16);if(contrast(hue,paper)>=4.58)return hue;}
  return goal;
}
export function resolveDiagnosticInk(surface) {
  return {warning:diagnosticInk(surface,['#87521d','#eec384']),
    error:diagnosticInk(surface,['#a53239','#f49d94'])};
}
export function resolveInstantInk({code:paper,ink,muted,accent}) {
  return {paper,ink,muted,accent,rule:mix(paper,ink,.46),...resolveDiagnosticInk(paper)};
}
function palette({surface, code, ink, muted, accent, dark = false}) {
  return Object.freeze({
    surface, code, page:code, ink, muted, accent, dark,
    border: mix(surface, ink, dark ? .19 : .17),
    hover: mix(surface, accent, dark ? .12 : .08),
    selected: mix(code, accent, dark ? .25 : .18),
    chat: mix(surface, accent, .055),
    chatInput: mix(code, surface, .18),
    chatBorder: mix(surface, accent, dark ? .34 : .27),
  });
}
// One work surface in each mode. Named schemes change the accent, not the
// editor or preview matte; their stored IDs remain valid across upgrades.
const lightDesk={surface:'#eff1f3',code:'#fcfcfb',ink:'#242930',muted:'#525b67'};
const darkDesk={surface:'#25282e',code:'#191b20',ink:'#e3e6ec',muted:'#9ca4b0',dark:true};
export const palettes = Object.freeze({
  neutralLight:palette({...lightDesk,accent:'#126753'}),
  neutralDark:palette({...darkDesk,accent:'#8ddbc1'}),
  light:palette({...lightDesk,accent:'#1a6249'}),
  amber:palette({...lightDesk,accent:'#884914'}),
  ocean:palette({...lightDesk,accent:'#05627a'}),
  lavender:palette({...lightDesk,accent:'#704387'}),
  dark:palette({...darkDesk,accent:'#9ae1bf'}),
  graphite:palette({...darkDesk,accent:'#efb486'}),
  midnight:palette({...darkDesk,accent:'#95d5fa'}),
  plum:palette({...darkDesk,accent:'#edabad'}),
});
export const paletteLabels = Object.freeze({
  system:'System', neutralLight:'Light', neutralDark:'Dark', light:'Forest light', amber:'Amber light', ocean:'Ocean light', lavender:'Berry light', dark:'Forest dark', graphite:'Amber dark', midnight:'Ocean dark', plum:'Berry dark', custom:'Custom',
});
export const editorFonts = Object.freeze({
  jetbrains:'"JetBrains Mono Variable", ui-monospace, monospace',
  system:'ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
  classic:'"Courier New", "Liberation Mono", Courier, monospace',
});
export const previewFonts = Object.freeze({
  cmu:'"CMU Serif", "Times New Roman", serif',
  book:'Georgia, Cambria, "Liberation Serif", serif',
  sans:'system-ui, -apple-system, "Segoe UI", sans-serif',
});
const known = (object, value) => typeof value === 'string' && Object.hasOwn(object, value);
const bounded = (value, min, max, fallback) => typeof value === 'number' && Number.isFinite(value)
  ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
const validColour = value => typeof value === 'string' && hex.test(value);
export function normalizeCustomPalette(value) {
  const custom = {};
  for (const key of ['surface','ink','muted','accent']) if(validColour(value?.[key]))custom[key]=value[key];
  // The old two-colour format can be opened without replacing the editor
  // background with the (possibly opposite-theme) preview background.
  if(validColour(value?.code))custom.code=value.code;
  else if(validColour(value?.page))custom.code=value.page;
  if(typeof value?.dark==='boolean')custom.dark=value.dark;
  return custom;
}
export function normalizeAppearance(value = {}) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    theme:known(paletteLabels, v.theme) ? v.theme : 'system', customPalette:normalizeCustomPalette(v.customPalette),
    editorFont:known(editorFonts, v.editorFont) ? v.editorFont : 'jetbrains',
    previewFont:known(previewFonts, v.previewFont) ? v.previewFont : 'cmu',
    editorWeight:bounded(v.editorWeight, 400, 800, 400),
    editorSize:bounded(v.editorSize, 9, 40, 14), previewSize:bounded(v.previewSize, 12, 40, 19),
    previewZoom:bounded(v.previewZoom, 50, 250, 100),
    instantMeasure:v.instantMeasure==='print'?'print':'reading',
    frost:bounded(v.frost, 0, 100, 52), grain:bounded(v.grain, 0, 100, 10),
    motion:v.motion === 'reduced' ? 'reduced' : 'system',
  };
}
export function resolvePalette(settings, systemDark = false) {
  if (settings.theme === 'system') return palettes[systemDark ? 'neutralDark' : 'neutralLight'];
  if (settings.theme !== 'custom') return known(palettes, settings.theme) ? palettes[settings.theme] : palettes.neutralLight;
  const custom = normalizeCustomPalette(settings.customPalette);
  const background = custom.code || custom.surface;
  const dark = background ? luminance(background) < .20 : custom.dark ?? systemDark;
  return palette({...palettes[dark ? 'neutralDark' : 'neutralLight'],...custom,dark});
}
export function resolveAppearancePaint(settings,systemDark=false) {
  const requested=resolvePalette(settings,systemDark);
  if(settings.theme!=='custom'){
    // Utility surfaces lift off the same light desk. The
    // document matte, native caption and all stored preset values stay put.
    const surface=mix(requested.code,'#ffffff',.65);
    const panels=requested.dark?requested:palette({...requested,surface,code:surface});
    return {requested,workspace:requested,panels,adjusted:false};
  }
  const device=(surface,code,dark)=>{
    const ink=readable(requested.ink,code),muted=readable(requested.muted,code),accent=readable(requested.accent,code);
    const p=palette({surface,code,ink,muted,accent,dark}),foregrounds=[ink,muted,accent];
    return {...p,
      hover:readableTint(code,accent,dark ? .12 : .08,foregrounds),
      selected:readableTint(code,accent,dark ? .25 : .18,foregrounds),
    };
  };
  const workspace=device(requested.surface,requested.code,requested.dark);
  const panels=device(requested.surface,requested.surface,luminance(requested.surface)<.20);
  const adjusted=[workspace,panels].some(effective=>['ink','muted','accent'].some(key=>effective[key]!==requested[key]));
  return {requested,workspace,panels,adjusted,
    syntax:{
      number:readable(workspace.dark?'#e6b88c':'#85451f',workspace.code),
      fence:readable(workspace.dark?'#d4aecc':'#684b70',workspace.code),
    }
  };
}
export function chooseTheme(settings, next, systemDark = false) {
  if (!known(paletteLabels, next)) return;
  // Entering the custom theme for the first time starts from the current one.
  // Switching away and back must *not* discard an edited custom palette.
  if (next === 'custom' && !Object.keys(settings.customPalette).length)
    settings.customPalette = normalizeCustomPalette(resolvePalette(settings, systemDark));
  settings.theme = next;
}
export function serializedSaver(write, onError) {
  let tail = Promise.resolve(), revision = 0;
  return value => {
    const next = normalizeAppearance(value), mine = ++revision;
    tail = tail.then(async () => {
      if (mine !== revision) return;
      try { await write(next); return true; } catch (error) { onError?.(error); return false; }
    });
    return tail;
  };
}
