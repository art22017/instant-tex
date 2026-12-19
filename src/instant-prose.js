// TeX's text ligatures apply to prose, not commands, code or URL spelling.
// Render call sites keep styled literals, \verb and maths out of this helper.
const proseTokens=/(?:\b(?:https?|ftp):\/\/|\bmailto:|\bwww\.|\b10\.\d{4,9}\/)[^\s<>]+|\b[\w.%+\-]+@[a-z\d][a-z\d.\-]*\.[a-z]{2,}\b|-{2,}/gi;
export function texProseDashes(text){
  return text.replace(proseTokens,token=>token==='--'?'–':token==='---'?'—':token);
}
