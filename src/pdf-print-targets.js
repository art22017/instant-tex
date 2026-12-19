// Inputs are PDF points, from the top left. A SyncTeX box often includes an
// entire TeX glue run (even past the physical page). Never paint that as ink.
const finite=Number.isFinite;
export function printedTargets(rects,text,w,h){
  const boxes=(Array.isArray(rects)?rects:[]).slice(0,32).filter(r=>Array.isArray(r)&&r.length===4&&r.every(finite)&&r[2]>0&&r[3]>0);
  const hits=[],edges=[],seen=new Set(),edgeKeys=new Set();
  for(const item of (text?.items||[]).slice(0,16000)){
    const {transform:m,width,height,str}=item;
    if(!str?.trim()||!m||m.length!==6||![...m,width,height].every(finite)||Math.abs(m[1])>.01||Math.abs(m[2])>.01||m[0]<=0||m[3]<=0||width<=0||height<=0)continue;
    const style=text?.styles?.[item.fontName],a=style?.ascent,d=style?.descent;
    const base=h-m[5],top=Math.max(0,base-height*(finite(a)&&a>.3&&a<1.6?a:.85)),bottom=Math.min(h,base-height*(finite(d)&&d<=0&&d>-.6?d:-.2)),left=Math.max(0,m[4]),right=Math.min(w,m[4]+width);
    if(right<=left||bottom<=top||bottom-top>h*.25)continue;
    for(const [x,y,bw,bh] of boxes){
      const cross=Math.min(bottom,y+bh)-Math.max(top,y);
      if(cross<.4*Math.min(bottom-top,bh))continue;
      const l=Math.max(left,x),r=Math.min(right,x+bw);
      if(r-l>=.7){
        const key=[l,r,top,bottom].map(v=>Math.round(v*10)).join(',');
        if(!seen.has(key)){seen.add(key);hits.push([l,top,r-l,bottom-top]);}
      }else if(Math.min(Math.abs(left-(x+bw)),Math.abs(right-x))<=1.75&&edges.length<8){
        // Section boxes may end exactly at the start of the printed title
        // (the preceding section number is separate). Ask native inverse sync
        // before extending the mark over that adjacent run, not the whitespace.
        const key=[left,right,top,bottom].map(v=>Math.round(v*10)).join(',');
        if(!edgeKeys.has(key)){edgeKeys.add(key);edges.push({rect:[left,top,right-left,bottom-top],x:(left+right)/2,y:base-.36*height});}
      }
    }
    if(hits.length>=48)break;
  }
  return {hits:hits.slice(0,48),edges};
}
