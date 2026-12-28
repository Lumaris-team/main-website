import {fmt,formula,parse,evaluator} from "./expression.js";
import {makeSeries,zeros,integral} from "./graph-math.js";
const finite=Number.isFinite;
const pair=([x,y])=>"("+fmt(x,5)+" ; "+fmt(y,5)+")";
const list=points=>points.length?points.slice(0,12).map(pair).join("  ·  ")+(points.length>12?" …":""):"Aucun point repéré dans la fenêtre";

function numericalDerivative(f,x,order=1) {
  const scale=Math.max(1,Math.abs(x));
  for(const factor of [2e-4,5e-4,1e-4,1e-3]) {
    const h=scale*factor;
    const fm2=f(x-2*h),fm1=f(x-h),f0=f(x),fp1=f(x+h),fp2=f(x+2*h);
    if([fm2,fm1,f0,fp1,fp2].every(finite)) {
      const value=order===1?(fm2-8*fm1+8*fp1-fp2)/(12*h):(-fp2+16*fp1-30*f0+16*fm1-fm2)/(12*h*h);
      if(finite(value))return value;
    }
  }
  return NaN;
}

function approxPrimitive(f,g) {
  const values=[[g.from,0]];
  for(const dir of [-1,1]) {
    const end=dir<0?g.xmin:g.xmax;
    if ((end-g.from)*dir<=0) continue;
    let x=g.from,y=0;
    for(let i=1;i<=480;i++) {
      const z=g.from+(end-g.from)*i/480,m=f((x+z)/2);
      const delta=(z-x)*(f(x)+4*m+f(z))/6;
      if (!finite(delta)||Math.abs(delta)>1e8) break;
      y+=delta;
      if (dir<0) values.unshift([z,y]); else values.push([z,y]);
      x=z;
    }
  }
  return values;
}

function oneSidedLimit(f,x,dir) {
  const samples=[];
  for(const power of [2,3,4,5,6,7]) {
    const h=Math.max(1,Math.abs(x))*10**-power;
    const value=f(x+dir*h);
    if(finite(value))samples.push(value);
  }
  if(!samples.length)return "non définie sur ce côté";
  const tail=samples.slice(-3),last=tail.at(-1);
  if(tail.length===3&&Math.abs(last)>=1e6&&Math.sign(tail[0])===Math.sign(tail[1])&&Math.sign(tail[1])===Math.sign(last)&&Math.abs(tail[1])>2*Math.abs(tail[0])&&Math.abs(last)>2*Math.abs(tail[1]))return Math.sign(last)>0?"semble tendre vers +∞":"semble tendre vers −∞";
  if(tail.length===3) {
    const scale=Math.max(1,...tail.map(Math.abs));
    if(Math.max(...tail.map(v=>Math.abs(v-last)))<=scale*1e-4)return fmt(last,6)+" · estimée numériquement";
  }
  return "pas de limite finie estimée · dernier échantillon "+fmt(last,6);
}

export function analyse(g) {
  const lines=[],markers=[],overlays=[],tables=[];
  const series=g.series.map(s=>{
    try{return makeSeries(s,g);}
    catch(e){return {error:e.message};}
  });
  const a=series[g.active],s=g.series[g.active];
  const add=(name,value)=>lines.push([name,value]);
  function overlay(name,color,fn,points) {overlays.push({name,color,fn,points});}
  function mark(name,points) {
    points=points.filter(p=>p.every(finite));
    markers.push(...points);add(name,list(points));
  }
  const r={series,lines,markers,overlays,tables};
  if(a.error)return r;
  const x=g.probe;
  if(a.fn) {
    const f=a.fn,y=f(x);
    const slope=z=>{const exact=a.slope?.(z);return finite(exact)?exact:numericalDerivative(f,z,1);};
    const second=z=>{const exact=a.second?.(z);return finite(exact)?exact:numericalDerivative(f,z,2);};
    const m=slope(x),lo=Math.max(g.xmin,s.start??-Infinity),hi=Math.min(g.xmax,s.end??Infinity);
    add("f("+fmt(x)+")",fmt(y));
    if(finite(y))markers.push([x,y]);
    if(g.derivative||g.tangent||g.extrema||g.variation||g.inflections) {
      add("f′(x)",a.d===null?"≈ "+fmt(m)+" · différences finies":formula(a.d)+" · f′("+fmt(x)+") ≈ "+fmt(m));
      if(g.derivative)overlay(a.d===null?"f′ numérique":"f′","#ffbf75",slope);
    }
    if(g.second) {
      add("f″(x)",a.d2===null?"≈ "+fmt(second(x))+" · différences finies":formula(a.d2)+" · f″("+fmt(x)+") ≈ "+fmt(second(x)));
      overlay(a.d2===null?"f″ numérique":"f″","#f8a2e3",second);
    }
    if(g.tangent) {
      if(finite(m)&&finite(y)) {
        const b=y-m*x;
        add("Tangente","y ≈ "+fmt(m)+"·x "+(b<0?"− ":"+ ")+fmt(Math.abs(b)));
        overlay("Tangente","#ffec92",v=>m*v+b);
      } else add("Tangente","Pente non définie ou non calculable en ce point.");
    }
    if(g.secant) {
      const y2=f(g.probe2),dx=g.probe2-x;
      if(finite(y)&&finite(y2)&&dx!==0) {
        const slopeSecant=(y2-y)/dx,b=y-slopeSecant*x;
        add("Sécante","pente ≈ "+fmt(slopeSecant)+" · entre "+pair([x,y])+" et "+pair([g.probe2,y2]));
        overlay("Sécante","#89d4ff",v=>slopeSecant*v+b);
        markers.push([g.probe2,y2]);
      } else add("Sécante","Choisis deux abscisses distinctes où f est définie.");
    }
    if(g.limits) {
      add("Limite à gauche","x → "+fmt(x)+"⁻ · "+oneSidedLimit(f,x,-1));
      add("Limite à droite","x → "+fmt(x)+"⁺ · "+oneSidedLimit(f,x,1));
    }
    if(g.primitive) {
      if(a.primitive) {
        add("F(x)",formula(a.F)+" + C · tracée pour C = 0");
        overlay("F","#72edb5",a.primitive);
      } else {
        add("F(x) ≈","∫ de "+fmt(g.from)+" à x de f(t) dt · calcul numérique sur un intervalle continu");
        overlay("F ≈","#72edb5",null,approxPrimitive(f,g));
      }
    }
    if(g.area) {
      const numeric=integral(f,g.from,g.to),area=integral(t=>Math.abs(f(t)),Math.min(g.from,g.to),Math.max(g.from,g.to));
      let value="Domaine ou convergence à vérifier. Aucune valeur fiable.";
      if(finite(numeric)&&finite(area)) {
        let exact=numeric;
        if(a.F!==null) {
          const primitiveAt=evaluator(a.F,g),left=primitiveAt(g.from),right=primitiveAt(g.to);
          if(finite(left)&&finite(right))exact=right-left;
        }
        value=(a.F!==null&&finite(exact)?"F("+fmt(g.to)+") − F("+fmt(g.from)+") = ":"≈ ")+fmt(exact)+" · aire géométrique ≈ "+fmt(area);
        r.shade=true;
      }
      add("∫ de "+fmt(g.from)+" à "+fmt(g.to),value);
    }
    if(g.roots)mark("Zéros ≈",zeros(f,lo,hi).map(v=>[v,0]));
    const critical=()=>zeros(slope,lo,hi);
    if(g.extrema) {
      const candidates=critical(),step=Math.max(1e-6,(hi-lo)*1e-5);
      mark("Minimums locaux ≈",candidates.filter(v=>slope(v-step)<0&&slope(v+step)>0).map(v=>[v,f(v)]));
      mark("Maximums locaux ≈",candidates.filter(v=>slope(v-step)>0&&slope(v+step)<0).map(v=>[v,f(v)]));
    }
    if(g.inflections) {
      const points=zeros(second,lo,hi).filter(v=>second(v-(hi-lo)*1e-5)*second(v+(hi-lo)*1e-5)<0).map(v=>[v,f(v)]);
      mark("Points d’inflexion ≈",points);
    }
    if(g.variation) {
      const bounds=[lo,...critical().filter(v=>v>lo+1e-7&&v<hi-1e-7),hi].sort((a,b)=>a-b);
      const parts=[];
      for(let i=1;i<bounds.length;i++) {
        const left=bounds[i-1],right=bounds[i],m=(left+right)/2,d=slope(m);
        if(finite(d))parts.push((d>1e-7?"↗ croissante":"↘ décroissante")+" sur ]"+fmt(left,5)+" ; "+fmt(right,5)+"[");
      }
      add("Variations",parts.length?parts.join(" · "):"Pas de variation estimable sur la fenêtre.");
    }
    if(g.crossings)series.forEach((other,i)=>{
      if(other.fn&&i!==g.active&&g.series[i].visible)
        mark("Avec "+g.series[i].name+" ≈",zeros(v=>f(v)-other.fn(v),lo,hi).map(v=>[v,f(v)]));
    });
    for(let i=0;i<=20;i++) {
      const z=g.from+(g.to-g.from)*i/20;
      tables.push([z,f(z),slope(z),second(z)]);
    }
    r.headers=[g.xLabel||"x",g.yLabel||"f(x)","f′(x)","f″(x)"];
  } else if(a.at) {
    const atProbe=a.at(x);
    add("Pour t = "+fmt(x),pair(atProbe));
    if(atProbe.every(finite))markers.push(atProbe);
    r.headers=["t","x(t)","y(t)"];
    for(let i=0;i<=60;i++) {
      const z=s.start+(s.end-s.start)*i/60;
      tables.push([z,...a.at(z)]);
    }
  } else if(s.kind==="points") {
    const n=s.points.length;
    r.headers=[g.xLabel||"x",g.yLabel||"y"];
    tables.push(...s.points);
    if(n) {
      const avg=i=>s.points.reduce((v,p)=>v+p[i],0)/n;
      const ys=s.points.map(p=>p[1]).sort((a,b)=>a-b),avgY=avg(1);
      const sy=Math.sqrt(ys.reduce((v,y)=>v+(y-avgY)**2,0)/n);
      add(n+" points","G ≈ "+pair([avg(0),avgY])+" · σᵧ ≈ "+fmt(sy));
      add("Ordonnées","min "+fmt(ys[0])+" · médiane "+fmt((ys[(n-1)>>1]+ys[n>>1])/2)+" · max "+fmt(ys[n-1]));
    }
    if(s.fit!=="none") {
      if(a.fit) {
        add("Ajustement","y ≈ "+a.fit.formula+" · R² ≈ "+fmt(a.fit.r2,5));
        overlay("Ajustement","#ffbe74",a.fit.fn);
      } else add("Ajustement","Vérifie les abscisses et le nombre de points. Le modèle exponentiel exige y > 0.");
    }
  } else {
    const n=Math.max(s.start,Math.min(s.end,Math.round(x))),p=a.points.find(v=>v[0]===n)||[n,NaN];
    add(s.kind==="explicit"?"u(n)":"u(n + 1)",s.expr+" · u("+n+") = "+fmt(p[1]));
    if(finite(p[1]))markers.push(p);
    let sum=0;
    for(const [j,v] of a.points) {sum+=v;tables.push([j,v,sum]);}
    r.headers=["n","u(n)","Σ u(k)"];
    add("Σ de "+s.start+" à "+s.end,fmt(sum));
    const diffs=a.points.slice(1).map((point,i)=>point[1]-a.points[i][1]);
    if(diffs.length)add("Sur ces rangs",diffs.every(v=>v===0)?"Constante":diffs.every(v=>v>=0)?"Croissante":diffs.every(v=>v<=0)?"Décroissante":"Non monotone ou valeurs manquantes");
    if(s.kind==="recurrence"&&g.cobweb) {
      try {
        const recur=evaluator(parse(s.expr,"nuabc"),g),stair=[[s.initial,0]];
        for(let i=1;i<a.points.length;i++) {
          const u=a.points[i-1][1],v=a.points[i][1];
          stair.push([u,v],[v,v]);
        }
        r.stair=stair;
        markers.length=0;
        overlay("y = x","#c0a1ff",v=>v);
        overlay("y = g(x)","#ffbe74",v=>recur(0,v));
        mark("Points fixes ≈",zeros(v=>recur(0,v)-v,g.xmin,g.xmax).map(v=>[v,v]));
      } catch {add("Escalier","Utilise une récurrence sans dépendance explicite en n.");}
    }
  }
  return r;
}
