import test from 'node:test';
import assert from 'node:assert/strict';
import {instantPrintMeasure} from '../src/instant-print-measure.js';
import {normalizeAppearance} from '../src/appearance.js';

test('continuous print-width guide uses only known simple geometry',()=>{
  assert.deepEqual(instantPrintMeasure(String.raw`\documentclass[a4paper]{article}
\usepackage[margin=2.3cm]{geometry}
\begin{document}continuous\end{document}`),{mm:164,explicit:true});
  assert.deepEqual(instantPrintMeasure(String.raw`\usepackage[letterpaper,hmargin={1in,25mm}]{geometry}`),{mm:165.5,explicit:true});
  assert.deepEqual(instantPrintMeasure(String.raw`\usepackage[textwidth=150mm]{geometry}`),{mm:150,explicit:true});
});
test('native layout changes and absent dimensions use an honest reference',()=>{
  assert.deepEqual(instantPrintMeasure(String.raw`% \usepackage[textwidth=125mm]{geometry}
\documentclass{article}`),{mm:160,explicit:false});
  assert.deepEqual(instantPrintMeasure(String.raw`\usepackage[a4paper,textwidth=190mm,landscape]{geometry}`),{mm:160,explicit:false});
  assert.deepEqual(instantPrintMeasure(String.raw`\usepackage[margin=1in]{geometry}
\setlength{\textwidth}{130mm}`),{mm:160,explicit:false});
  assert.equal(normalizeAppearance().instantMeasure,'reading');
  assert.equal(normalizeAppearance({instantMeasure:'print'}).instantMeasure,'print');
  assert.equal(normalizeAppearance({instantMeasure:'pages'}).instantMeasure,'reading');
});
