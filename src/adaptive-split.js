const progress=(width,from,to)=>Math.max(0,Math.min(1,(width-from)/(to-from)));

// Source benefits from a few more columns at laptop sizes, while the
// typeset view gets its room back on a wider desk. Interpolate instead of
// jumping a whole percentage point when the window crosses a breakpoint.
export function adaptiveSourceShare(width){
  if(!Number.isFinite(width)||width<=0)return 42;
  const share=.42+.05*progress(width,640,800)-.01*progress(width,800,900)-.04*progress(width,960,1150);
  const ideal=Math.min(670,Math.max(280,width*share));
  return Math.max(25,Math.min(50,Math.round(10000*ideal/width)/100));
}
