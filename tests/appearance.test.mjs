import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chooseTheme,contrast,editorFonts,luminance,normalizeAppearance,onColour,palettes,paletteLabels,previewFonts,resolveAppearancePaint,resolvePalette,resolveInstantInk,scrollMaterial,serializedSaver} from '../src/appearance.js';
import {adaptiveSourceShare} from '../src/adaptive-split.js';

test('old preferences keep sizes, weight, zoom, preset and valid custom colours',()=>{
  const legacy = {theme:'lavender',editorSize:16,previewSize:23,editorWeight:700,previewZoom:130,
    customPalette:{surface:'#102030',ink:'#abcdef',dark:true,accent:'red'}};
  const s=normalizeAppearance(legacy);
  assert.equal(s.theme,'lavender');assert.equal(s.editorSize,16);assert.equal(s.previewSize,23);
  assert.equal(s.editorWeight,700);assert.equal(s.previewZoom,130);
  assert.deepEqual(s.customPalette,{surface:'#102030',ink:'#abcdef',dark:true});
  assert.deepEqual([s.editorFont,s.previewFont,s.frost,s.grain,s.motion],['jetbrains','cmu',52,10,'system']);
  assert.deepEqual(normalizeAppearance(s),s);
});
test('new code uses medium weight without changing existing selections',()=>{
  assert.equal(normalizeAppearance().editorWeight,400);
  assert.equal(normalizeAppearance({editorWeight:undefined}).editorWeight,400);
  for(const editorWeight of [400,500,670,735,800])assert.equal(normalizeAppearance({editorWeight}).editorWeight,editorWeight);
});
test('quieter default grain does not rewrite user-selected strengths',()=>{
  assert.equal(normalizeAppearance().grain,10);
  for(const grain of [0,18,65,100])assert.equal(normalizeAppearance({grain}).grain,grain);
});
test('stored preferences cannot inject arbitrary CSS, colours or object members',()=>{
  for(const bad of [null,NaN,[],false,{},'text'])assert.deepEqual(normalizeAppearance(bad),normalizeAppearance());
  for(const bad of ['__proto__','toString','url(https://example.invalid)','inherit','constructor']){
    const s=normalizeAppearance({theme:bad,previewFont:bad,editorFont:bad,motion:bad,customPalette:{accent:bad}});
    assert.equal(s.theme,'system');assert.equal(s.previewFont,'cmu');assert.equal(s.editorFont,'jetbrains');
    assert.equal(s.motion,'system');assert.deepEqual(s.customPalette,{});
  }
});
test('finite ranges clamp, invalid values fall back, and 0 really disables effects',()=>{
  const s=normalizeAppearance({frost:0,grain:200,editorSize:4,previewSize:NaN,editorWeight:999,previewZoom:254});
  assert.deepEqual([s.frost,s.grain,s.editorSize,s.previewSize,s.editorWeight,s.previewZoom],[0,100,9,19,800,250]);
  assert.equal(normalizeAppearance({grain:-5}).grain,0);assert.equal(normalizeAppearance({frost:'20'}).frost,52);
});
test('ten built-in palettes have readable code, page, muted text and accent actions',()=>{
  assert.equal(Object.keys(palettes).length,10);assert.equal(Object.keys(paletteLabels).length,12);
  for(const [theme,p] of Object.entries(palettes)){
    assert.equal(p.code,p.page,theme);
    assert.equal(p.code,palettes[p.dark?'neutralDark':'neutralLight'].code,theme);
    for(const fg of ['ink','muted','accent'])for(const bg of ['surface','code','page'])
      assert.ok(contrast(p[fg],p[bg])>=4.5,theme+' '+fg+' on '+bg);
    assert.ok(contrast(p.accent,onColour(p.accent))>=4.5);
    for(const k of Object.keys(p).filter(k=>k!=='dark'))assert.match(p[k],/^#[a-f\d]{6}$/i);
  }
  assert.equal(luminance('#ffffff'),1);assert.equal(luminance('#000000'),0);assert.equal(contrast('#000000','#ffffff'),21);
});
test('system scheme follows the OS without changing the stored setting',()=>{
  const s=normalizeAppearance({theme:'system'});assert.equal(resolvePalette(s,false),palettes.neutralLight);
  assert.equal(resolvePalette(s,true),palettes.neutralDark);assert.equal(s.theme,'system');
});
test('switching away from custom and back preserves the exact palette',()=>{
  const s=normalizeAppearance({theme:'midnight'});chooseTheme(s,'custom');
  assert.deepEqual(resolvePalette(s),palettes.midnight);
  s.customPalette.accent='#badabc';chooseTheme(s,'ocean');chooseTheme(s,'custom');
  assert.equal(resolvePalette(s).accent,'#badabc');assert.equal(resolvePalette(s).dark,true);
  const saved=normalizeAppearance(JSON.parse(JSON.stringify(s)));assert.deepEqual(resolvePalette(saved),resolvePalette(s));
  chooseTheme(s,'not-a-theme');assert.equal(s.theme,'custom');
});
test('a new custom theme can be seeded from the real system dark palette',()=>{
  const s=normalizeAppearance({theme:'system'});chooseTheme(s,'custom',true);
  assert.deepEqual(resolvePalette(s),palettes.neutralDark);
});
test('partial historic custom palettes are completed without inventing persisted fields',()=>{
  const s=normalizeAppearance({theme:'custom',customPalette:{dark:true,accent:'#abcdef'}});
  assert.equal(resolvePalette(s).code,palettes.dark.code);assert.equal(resolvePalette(s).accent,'#abcdef');
  assert.deepEqual(s.customPalette,{accent:'#abcdef',dark:true});
  s.customPalette.surface='#ffffff';assert.equal(resolvePalette(s).dark,false);
});
test('paint repairs unreadable foregrounds without persisting or rewriting custom scheme choices',()=>{
  const swatches={surface:'#ededed',code:'#20201f',ink:'#20201e',accent:'#eeeeee',muted:'#303032'};
  const s=normalizeAppearance({theme:'custom',customPalette:swatches});
  for(const background of ['#20201f','#fcfbf9','#777777','#777878']){
    s.customPalette.code=background;
    const raw=structuredClone(s.customPalette);
    const {workspace,panels,adjusted,requested,syntax}=resolveAppearancePaint(s);
    assert.ok(adjusted);assert.deepEqual(s.customPalette,raw);
    assert.equal(workspace.code,background);assert.equal(panels.surface,swatches.surface);
    for(const key of Object.keys(raw))assert.equal(requested[key],raw[key]);
    for(const effective of [workspace,panels]){
      for(const token of ['ink','muted','accent'])for(const against of ['code','hover','selected'])
        assert.ok(contrast(effective[token],effective[against])>=4.5,[background,effective,token,against]);
      assert.ok(contrast(effective.accent,onColour(effective.accent))>=4.5);
    }
    for(const colour of Object.values(syntax))assert.ok(contrast(colour,workspace.code)>=4.5);
  }
  for(const theme of Object.keys(palettes)){
    const paint=resolveAppearancePaint(normalizeAppearance({theme}));
    assert.equal(paint.workspace,palettes[theme]);
    if(paint.workspace.dark)assert.equal(paint.panels,palettes[theme]);
    else {
      assert.ok(luminance(paint.panels.surface)>luminance(paint.workspace.code));
      for(const token of ['ink','muted','accent'])for(const against of ['surface','hover','selected'])
        assert.ok(contrast(paint.panels[token],paint.panels[against])>=4.5,[theme,token,against]);
    }
    assert.equal(paint.adjusted,false);
  }
});
test('font choices are fixed offline stacks; preview changes have no effect on editor settings',()=>{
  assert.deepEqual(Object.keys(editorFonts),['jetbrains','system','classic']);assert.deepEqual(Object.keys(previewFonts),['cmu','book','sans']);
  const s=normalizeAppearance({previewFont:'sans',editorFont:'classic'});
  assert.match(editorFonts[s.editorFont],/Courier/);assert.match(previewFonts[s.previewFont],/system-ui/);
});
test('fast consecutive saves keep only the newest state and do not mutate snapshots',async()=>{
  let unblock;const first=new Promise(r=>{unblock=r;});const seen=[];
  const save=serializedSaver(async s=>{seen.push(s);if(seen.length===1)await first;});
  const s=normalizeAppearance();const a=save(s);await Promise.resolve();
  s.grain=2;const b=save(s);s.grain=97;const c=save(s);s.grain=0;
  unblock();await Promise.all([a,b,c]);assert.deepEqual(seen.map(s=>s.grain),[10,97]);
});
test('a failed write leaves the next real change writable',async()=>{
  const seen=[],errors=[];const save=serializedSaver(async s=>{seen.push(s.theme);if(seen.length===1)throw Error('disk full');}, e=>errors.push(e.message));
  await save(normalizeAppearance());await save(normalizeAppearance({theme:'plum'}));
  assert.deepEqual(errors,['disk full']);assert.deepEqual(seen,['system','plum']);
});

test('old opposite preview or paper preferences cannot split the current workspace theme',()=>{
  for(const [theme,instantAppearance] of [['midnight','paper'],['light','ink']]){
    const saved=normalizeAppearance({theme,instantAppearance,softenPdf:false,instantMeasure:'print'});
    assert.deepEqual(saved,normalizeAppearance({theme,instantMeasure:'print'}));
    const p=resolvePalette(saved);
    assert.equal(resolveInstantInk(p).paper,p.code);
  }
  const saved=normalizeAppearance({theme:'custom',customPalette:{code:'#222222',page:'#ffffff',surface:'#fafafa',border:'#000000'}});
  assert.deepEqual(saved.customPalette,{code:'#222222',surface:'#fafafa'});
  const custom=resolvePalette(saved);
  assert.equal(custom.dark,true,'the work surface, not the sidebar, determines light/dark');
  assert.equal(custom.code,'#222222');
  assert.equal(custom.page,custom.code);
  assert.equal(resolveInstantInk(custom).paper,custom.code);
  assert.equal(normalizeAppearance({customPalette:{page:'#aabbcc',code:'not a color'}}).customPalette.code,'#aabbcc');
});

test('Instant uses the shared desk with readable semantic diagnostic colors',()=>{
  for(const [name,ide] of Object.entries(palettes)){
    const doc=resolveInstantInk(ide);
    assert.equal(doc.paper,ide.code,name);
    assert.equal(doc.ink,ide.ink,name);
    assert.equal(doc.accent,ide.accent,name);
    for(const token of ['ink','muted','accent','warning','error'])assert.ok(contrast(doc[token],doc.paper)>=4.5,[name,token]);
  }
});
test('native scroll thumb stays just above 3:1 idle; hover is stronger, even with hostile custom ink',()=>{
  for(const [paper,ink] of [...Object.values(palettes).flatMap(p=>[[p.surface,p.ink],[p.code,p.ink],[p.page,p.ink]]),
      ['#b2b2b2','#b2b2b2'],['#515151','#515151']]){
    const s=scrollMaterial(paper,ink),idle=contrast(s.track,s.thumb);
    assert.equal(s.track,paper,'the scrollbar track must not look like a vertical stripe');
    assert.ok(idle>=3.18&&idle<3.30,[paper,ink,idle]);
    assert.ok(contrast(s.track,s.hover)>idle);assert.ok(contrast(s.track,s.pressed)>=contrast(s.track,s.hover));
  }
});

test('verified LaTeX errors and preview warnings retain contrast on custom work surfaces',()=>{
  const paper=resolveInstantInk(palettes.light),ink=resolveInstantInk(palettes.midnight);
  assert.notEqual(paper.error,ink.error);
  for(const background of ['#444444','#777777','#868686','#a0a0a0']){
    const custom=resolveInstantInk({...palettes.midnight,code:background});
    for(const token of ['error','warning'])assert.ok(contrast(custom[token],background)>=4.5,[background,custom[token]]);
  }
});
test('automatic split gives source more room on laptops, then eases to 42% on desktop',()=>{
  assert.deepEqual([0,NaN,800,900,960,1150,1440].map(adaptiveSourceShare),[42,42,47,46,46,42,42]);
  assert.equal(adaptiveSourceShare(640),43.75);
  assert.equal(adaptiveSourceShare(520),50);
  assert.equal(adaptiveSourceShare(1920),34.9);
  const pixels=width=>adaptiveSourceShare(width)*width/100;
  for(let width=640;width<=1440;width++){
    const change=pixels(width+1)-pixels(width);
    assert.ok(change>=-.13&&change<=.85,[width,change]);
  }
});
