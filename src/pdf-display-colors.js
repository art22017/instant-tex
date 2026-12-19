// PDF.js pageColors uses an SVG filter and can round a blank page away
// from the workspace color (e.g. #1b1d1e became #1a1c1e). Map this bounded
// display bitmap directly for exact endpoints in Chromium and WebKit.
const channelLight=Float64Array.from({length:256},(_,i)=>{
  const c=i/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
});
function rgb(hex){
  if(!/^#[\da-f]{6}$/i.test(hex))throw new Error('Invalid PDF preview palette');
  return [1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16));
}
export function recolorPdfPixels(pixels,{foreground,background}){
  const f=rgb(foreground),b=rgb(background);
  const maps=f.map((from,i)=>Uint8Array.from({length:256},(_,j)=>Math.round(from+(b[i]-from)*j/255)));
  for(let i=0;i<pixels.length;i+=4){
    const r=pixels[i], g=pixels[i+1], b=pixels[i+2];
    const shade=Math.round(255*(.2126*channelLight[r]+.7152*channelLight[g]+.0722*channelLight[b]));
    const R=maps[0][shade],G=maps[1][shade],B=maps[2][shade];
    if(r===g&&g===b){pixels[i]=R;pixels[i+1]=G;pixels[i+2]=B;continue;}
    // Invert the light/dark relationship, not red/blue/green identities.
    // Restore some of the source hue around the new luminance. A single
    // gamut scale avoids clipping one channel more than another.
    const gray=.2126*r+.7152*g+.0722*b,dr=r-gray,dg=g-gray,db=b-gray;
    const limit=(v,d)=>d>0?(255-v)/d:d<0?-v/d:1;
    const gain=Math.min(.64,limit(R,dr),limit(G,dg),limit(B,db));
    pixels[i]=Math.round(R+gain*dr);pixels[i+1]=Math.round(G+gain*dg);pixels[i+2]=Math.round(B+gain*db);
  }
  return pixels;
}
