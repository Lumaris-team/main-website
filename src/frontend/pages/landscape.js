// A still, seeded illustration. Paint only at initial layout and on width changes.
export function landscape(canvas, { compact = false } = {}) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  let previous = "";
  function draw() {
    const w = canvas.clientWidth;
    const horizon = compact ? Math.round(canvas.clientHeight * .84)
      : (document.querySelector("#demo")?.offsetTop || 648) - 48;
    const h = compact ? canvas.clientHeight : horizon + 224;
    if (!w || previous === w + "/" + h) return;
    previous = w + "/" + h;
    const ratio = Math.min(devicePixelRatio, 2, 3840 / w);
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    if (!compact) canvas.style.height = h + "px";
    ctx.scale(ratio, ratio);
    let seed = 314;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const scale = Math.min(1.25, w / 1150);
    const gradient = (y, end, stops) => {
      const g = ctx.createLinearGradient(0,y,0,end);
      stops.forEach(([at, color]) => g.addColorStop(at,color));
      return g;
    };
    function polygon(points, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const [x,y] of points) ctx.lineTo(x,y);
      ctx.closePath();
      ctx.fill();
    }
    function disk(x,y,r,c) {
      ctx.beginPath();
      ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fillStyle=c;
      ctx.fill();
    }
    function glow(x,y,r,rgb,opacity) {
      const g=ctx.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,'rgba('+rgb+','+opacity+')');
      g.addColorStop(1,'rgba('+rgb+',0)');
      disk(x,y,r,g);
    }
    ctx.fillStyle = gradient(0,horizon,[[0,"#06091b"],[.37,"#121c48"],[.65,"#313d86"],[.8,"#7263ba"],[.92,"#d48bd1"],[1,"#ffb294"]]);
    ctx.fillRect(0,0,w,h);
    glow(w*.14,horizon*.65,w*.37,"47,88,235",.24);
    glow(w*.87,horizon*.79,w*.32,"164,93,255",.33);
    // Fine stars and a few bright diffraction spikes.
    for (let i=0;i<w*.57;i++) {
      const x=random()*w, y=random()*horizon*.95;
      const r=random()**4*1.1+.23;
      if (y < 95 || (x>w*.16 && x<w*.84 && y<horizon-100)) ctx.globalAlpha=.3;
      ctx.globalAlpha*=(.28+random()*.72)*(1-y/horizon*.6);
      disk(x,y,r,"#fff");
      if (r>1.26 && ctx.globalAlpha>.48) {
        glow(x,y,9,"195,208,255",.55);
        polygon([[x-4,y],[x-.6,y-.6],[x,y-6],[x+.6,y-.6],[x+4,y],[x+.6,y+.6],[x,y+6],[x-.6,y+.6]],"#f9fcff");
      }
      ctx.globalAlpha=1;
    }
    const moonX = w * (compact ? .68 : w < 720 ? .78 : .835);
    const moonY = compact ? horizon * .37 : horizon - (w < 720 ? 91 : 273 * scale);
    const radius = compact ? 19 : 34 * scale;
    glow(moonX,moonY,radius*5,"201,202,255",.35);
    glow(moonX,moonY,radius*2,"244,221,255",.4);
    disk(moonX,moonY,radius,gradient(moonY-radius,moonY+radius,[[0,"#fffdfe"],[1,"#fbdafa"]]));
    for (const [x,y,length] of [[.105,.49,120],[.79,.22,72],[.19,.24,46]]) {
      const left=w*x, bottom=horizon*y;
      const trail=ctx.createLinearGradient(left,bottom,left+length*scale,bottom);
      trail.addColorStop(0,"#dceaff"); trail.addColorStop(1,"#a7c7ff00");
      polygon([[left,bottom],[left+length*scale,bottom-length*scale*.43],[left,bottom+1.6]],trail);
      glow(left,bottom,6,"220,229,255",.7);
    }
    // Displace each ridge recursively at smaller scales to break the silhouette.
    function ridge(a,b,amp) {
      if (b[0]-a[0]<2) return [a];
      const m=[(a[0]+b[0])/2,(a[1]+b[1])/2+(random()-.5)*amp];
      return ridge(a,m,amp*.57).concat(ridge(m,b,amp*.57));
    }
    function layer(profile,color,amount,light) {
      const anchors=profile.map(([x,y])=>[x*w,horizon-y*Math.max(.52,scale)]);
      const edge=anchors.slice(1).flatMap((b,i)=>ridge(anchors[i],b,amount*scale));
      edge.push(anchors.at(-1));
      polygon([...edge,[w,horizon],[0,horizon]],color);
      if (light) {
        for(let i=5;i<edge.length;i+=5) {
          const [x,y]=edge[i], [a,b]=edge[i-5];
          const side=x<w/2 ? 1 : -1;
          const len=Math.max(0,(horizon-y)*(.06+random()*.23));
          const endX=(x+a)/2-side*len*(.3+random()*.65);
          if ((y-b)*side>0) {
            polygon([...edge.slice(i-5,i+1),[(x+endX)/2,(y+len*.6)],[endX,y+len],
              [a-side*len*.25,b+len*.27]],light);
          }
        }
      }
      return edge;
    }
    layer([[0,140],[.24,102],[.34,67],[.39,88],[.46,39],[.57,69],[.61,52],[.73,101],[1,144]],"#8b69b0",32,"#ffcee555");
    layer([[0,202],[.1,232],[.16,162],[.21,187],[.31,90],[.35,102],[.48,20],[.56,44],[.64,70],[.72,141],[.76,112],[.865,206],[.96,154],[1,184]],gradient(horizon-220,horizon,[[0,"#313575"],[1,"#8660aa"]]),48,"#e8c1f942");
    layer([[0,215],[.14,136],[.19,128],[.27,72],[.4,46],[.45,12],[.57,23],[.69,57],[.77,100],[.8,87],[.92,174],[1,192]],"#353375",28,"#8379ca42");
    function pine(x,y,size,color) {
      ctx.fillStyle=color;
      ctx.fillRect(x-size*.014,y-size,size*.028,size);
      for(let j=1;j<=9;j++) {
        const half=size*(j+2)*(.011+random()*.008);
        const mid=y-size+size*j*.093;
        polygon([[x,mid-size*.18],[x-half*.67,mid],[x-half*.46,mid],[x-half,mid+size*.095],[x,mid+size*.06],[x+half,mid+size*.1],[x+half*.5,mid],[x+half*.66,mid]],color);
      }
    }
    const forest=layer([[0,175],[.12,93],[.25,54],[.28,41],[.38,23],[.45,4],[.59,14],[.68,41],[.79,73],[.87,79],[1,143]],"#171f50",17);
    for(const [x,y] of forest) pine(x,y+3,4+random()*Math.abs(.5-x/w)*45,"#171f50");
    // Twilight reflected in a narrow lake.
    ctx.fillStyle=gradient(horizon,h,[[0,"#d791c7"],[.12,"#734aaa"],[.5,"#222552"],[1,"#070a16"]]);
    ctx.fillRect(0,horizon,w,h-horizon);
    for(let i=0;i<650;i++) {
      ctx.fillStyle=i%2 ? "#ffdcd831" : "#1d225942";
      ctx.fillRect(random()*w,horizon+random()**2*105,1+random()*w*.05,random()*1.5);
    }
    for (const side of [0,1]) {
      ctx.save();
      if(side){ctx.translate(w,0);ctx.scale(-1,1)}
      const width = w * (side ? .4 : .37);
      polygon([[0,horizon-65],[width*.45,horizon-29],[width,horizon+6],[0,horizon+38]],"#0c1232");
      for(let i=0;i<220;i++) {
        const t=random();
        pine(t*width,horizon+8-62*(1-t), (1-t)*(20+random()*86)*scale+3,"#0c1232");
      }
      const c="#070d24";
      polygon([[0,horizon-48],[w*.3,horizon+60],[w*.5,h],[0,h]],c);
      for(let i=0;i<65;i++) {
        const t=random();
        pine(t*w*.23,horizon-19+75*t,(1-t)*(105+random()*151)*Math.max(.5,scale)+20,c);
      }
      ctx.restore();
    }
  }
  draw();
  const observer = new ResizeObserver(draw);
  observer.observe(compact ? canvas : document.querySelector(".hero") || canvas);
}
