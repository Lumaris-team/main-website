import {fmt} from "./expression.js";

const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
function tick(span,pixels) {
  const scale=span/Math.max(2,pixels/78);
  const base=10**Math.floor(Math.log10(scale));
  return base*[1,2,5,10].find(v=>v*base>=scale);
}
export function geometry(canvas,g) {
  const w=canvas.clientWidth,h=canvas.clientHeight;
  const dx=(g.xmax-g.xmin)/w, dy=(g.ymax-g.ymin)/h;
  return {w,h,dx,dy,X:x=>(x-g.xmin)/dx,Y:y=>(g.ymax-y)/dy,x:p=>g.xmin+dx*p,y:p=>g.ymax-dy*p};
}
export function draw(canvas,g,r) {
  const {w,h,dx,dy,X,Y,x}=geometry(canvas,g);
  if (!w||!h) return;
  const ratio=Math.min(3,Math.max(1,devicePixelRatio),Math.sqrt(6000000/(w*h)));
  const ctx=canvas.getContext("2d");
  if(canvas.width!==Math.round(w*ratio)) canvas.width=Math.round(w*ratio);
  if(canvas.height!==Math.round(h*ratio)) canvas.height=Math.round(h*ratio);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.fillStyle="#0a1125"; ctx.fillRect(0,0,w,h);
  ctx.font="11px system-ui";ctx.lineJoin="round";ctx.lineCap="round";
  function segment(a,b,c,d,color) {
    ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();
  }
  const ox=clamp(X(0),0,w), oy=clamp(Y(0),0,h);
  const sx=tick(w*dx,w),sy=tick(h*dy,h*1.35);
  ctx.lineWidth=1;
  for(let i=0;i<2;i++) {
    const min=i?g.ymin:g.xmin, step=i?sy:sx, max=i?g.ymax:g.xmax;
    const start=Math.ceil(min/step);
    for(let j=0;j<100;j++) {
      const v=(start+j)*step;
      if (v>max) break;
      const p=i?Y(v):X(v);
      if (g.grid) {
        const color="rgba(170,200,255,.115)";
        if(i) segment(0,p,w,p,color);else segment(p,0,p,h,color);
      }
      if (!g.axes || (i&&v===0)) continue;
      ctx.fillStyle="#a6b6d1";
      const label=fmt(v,7), tw=ctx.measureText(label).width;
      if(i && p>15 && p<h-6) ctx.fillText(label,clamp(ox+6,5,w-tw-6),p+4);
      if(!i && p>tw/2+3 && p<w-tw/2-3) ctx.fillText(label,p-tw/2,clamp(oy+16,16,h-7));
    }
  }
  if(g.axes) {
    if(X(0)===ox) segment(ox,0,ox,h,"#627594");
    if(Y(0)===oy) segment(0,oy,w,oy,"#627594");
  }
  const dot=(a,b,color,size=3)=>{
    if (!Number.isFinite(a+b)||a<0||b<0||a>w||b>h) return;
    ctx.fillStyle=color; ctx.strokeStyle="#0a1125";ctx.lineWidth=1.3;
    ctx.beginPath();ctx.arc(a,b,size,0,2*Math.PI);ctx.fill();ctx.stroke();
  };
  function path(points,color,mode="line",dashed=false,dots=false,active=false) {
    ctx.strokeStyle=color;ctx.lineWidth=active?2.6:1.9;
    ctx.setLineDash(dashed?[7,5]:[]);
    ctx.beginPath();
    let last=null;
    const bar=Math.min(40,w/(points.length+1)*.7);
    for(const [a,b] of points) {
      const u=X(a),v=Y(b);
      if (!Number.isFinite(u+v)||Math.abs(u)+Math.abs(v)>1e7) {last=null;continue;}
      if (mode==="bars") {
        ctx.fillStyle=color+"af";ctx.fillRect(u-bar/2,oy,bar,v-oy);
      } else if(mode!=="scatter") {
        if(last===null) ctx.moveTo(u,v);
        else {if(mode==="step") ctx.lineTo(u,last);ctx.lineTo(u,v);}
        last=v;
      }
    }
    ctx.stroke();ctx.setLineDash([]);
    if (dots || mode==="scatter") for(const [a,b] of points) dot(X(a),Y(b),color,points.length>200?2.3:4);
  }
  function curve(f,color,dashed,shade=false,active=false) {
    const points=[];
    const count=Math.min(2400,Math.ceil(w*1.6));
    let prev;
    for(let i=0;i<=count;i++) {
      const v=x(w*i/count), y=f(v);
      // A large jump across a pole must not become a vertical line.
      if (prev && Math.abs(y-prev[1])>dy*h*.38) {
        const mid=f((prev[0]+v)/2);
        if (!Number.isFinite(mid)||Math.abs(mid-(prev[1]+y)/2)>dy*h*.1) points.push([v,NaN]);
      }
      if(shade && v>=Math.min(g.from,g.to) && v<=Math.max(g.from,g.to) && Number.isFinite(y)) {
        ctx.fillStyle=y<0?"#bc93ff40":"#63d6ff40";
        ctx.fillRect(X(v),oy,w/count+.08,clamp(Y(y),0,h)-oy);
      }
      prev=[v,y];points.push(prev);
    }
    path(points,color,"line",dashed,false,active);
  }
  r.series.forEach((v,i)=>{
    const s=g.series[i],active=i===g.active;
    if(v.error || !s.visible) return;
    if(v.fn) curve(v.fn,s.color,false,active&&r.shade,active);
    else if(active&&r.stair) path(r.stair,s.color);
    else path(v.points,s.color,s.mode||(v.at||g.join?"line":"scatter"),false,!v.at&&s.mode!=="bars",active);
  });
  if(g.series[g.active].visible) {
    for(const v of r.overlays) {
      if(v.fn) curve(v.fn,v.color,true);
      else path(v.points,v.color,"line",true);
    }
    for(const [a,b] of r.markers) dot(X(a),Y(b),"#ffffff",4.4);
  }
  if (g.axes) {
    ctx.font="bold 12px system-ui";ctx.fillStyle="#d8efff";
    ctx.fillText(g.yLabel,clamp(ox+8,8,w*.60),16,w*.36);
    ctx.textAlign="right";ctx.fillText(g.xLabel,w-10,clamp(oy-10,32,h-10),w*.45);ctx.textAlign="left";
  }
}

export function fitBounds(g,r) {
  const xs=[],ys=[];
  function include(x,y) { if(Number.isFinite(x+y)&&Math.max(Math.abs(x),Math.abs(y))<9e8){xs.push(x);ys.push(y);} }
  r.series.forEach((v,i)=>{
    if (v.error || !g.series[i].visible) return;
    if(v.points) {
      for(const [x,y] of (i===g.active&&r.stair?r.stair:v.points)) include(x,y);
      if (g.series[i].mode==="bars") ys.push(0);
    }
    if(v.fn) {
      const s=g.series[i], start=s.start??g.xmin, end=s.end??g.xmax;
      for(let j=0;j<=400;j++){
        const x=start+(end-start)*j/400;
        include(x,v.fn(x));
      }
    }
  });
  function bounds(values) {
    if (!values.length) return null;
    const min=Math.min(...values),max=Math.max(...values),d=Math.max(1e-5,(max-min)*.09||1);
    return [Math.max(-1e9,min-d),Math.min(1e9,max+d)];
  }
  if(xs.length && !g.series.some(s=>s.visible&&s.kind==="function"&&s.start==null))
    [g.xmin,g.xmax]=bounds(xs);
  if(ys.length) [g.ymin,g.ymax]=bounds(ys);
}
