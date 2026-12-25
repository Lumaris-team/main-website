import {fmt,formula,parse,evaluator} from "./expression.js";
import {makeSeries,zeros,integral} from "./graph-math.js";
const finite=Number.isFinite;
const pair=([x,y])=>"("+fmt(x,5)+" ; "+fmt(y,5)+")";
const list=points=>points.length?points.slice(0,12).map(pair).join("  ·  ")+(points.length>12?" …":""):"Aucun point repéré dans la fenêtre";

function approxPrimitive(f,g) {
  const values=[[g.from,0]];
  for(const dir of [-1,1]) {
    const end=dir<0?g.xmin:g.xmax;
    if ((end-g.from)*dir<=0) continue;
    let x=g.from,y=0;
    for(let i=1;i<=480;i++) {
      const z=g.from+(end-g.from)*i/480, m=f((x+z)/2);
      const delta=(z-x)*(f(x)+4*m+f(z))/6;
      if (!finite(delta) || Math.abs(delta)>1e8) break;
      y+=delta;
      if (dir<0) values.unshift([z,y]); else values.push([z,y]);
      x=z;
    }
  }
  return values;
}

export function analyse(g) {
  const lines=[],markers=[],overlays=[],tables=[];
  const series=g.series.map((s,i)=>{
    try {return makeSeries(s,g);}
    catch(e){return {error:e.message};}
  });
  const a=series[g.active], s=g.series[g.active];
  const add=(name,value)=>lines.push([name,value]);
  function overlay(name,color,fn,points) {overlays.push({name,color,fn,points});}
  function mark(name,points) {
    points=points.filter(p=>p.every(finite));
    markers.push(...points);add(name,list(points));
  }
  const r={series,lines,markers,overlays,tables};
  if (a.error) return r;
  const x=g.probe;
  if (a.fn) {
    const f=a.fn, y=f(x), m=a.slope?.(x);
    const lo=Math.max(g.xmin,s.start??-Infinity),hi=Math.min(g.xmax,s.end??Infinity);
    add("f("+fmt(x)+")",fmt(y));
    if (finite(y)) markers.push([x,y]);
    if (g.derivative || g.tangent || g.extrema) {
      add("f′(x)",a.d===null?"Formule non disponible":formula(a.d)+"   ·   f′("+fmt(x)+") ≈ "+fmt(m));
      if(g.derivative && a.slope) overlay("f′","#ffbf75",a.slope);
    }
    if (g.second) {
      add("f″(x)",a.d2===null?"Formule non disponible":formula(a.d2)+"   ·   f″("+fmt(x)+") ≈ "+fmt(a.second(x)));
      if(a.second) overlay("f″","#f8a2e3",a.second);
    }
    if (g.tangent) {
      if (finite(m) && finite(y)) {
        const b=y-m*x;
        add("Tangente","y ≈ "+fmt(m)+"·x "+(b<0?"− ":"+ ")+fmt(Math.abs(b)));
        overlay("Tangente","#ffec92",v=>m*v+b);
      } else add("Tangente","Pente non définie ou non calculable en ce point.");
    }
    if (g.primitive) {
      if (a.primitive) {
        add("F(x)",formula(a.F)+" + C   ·   tracée pour C = 0");
        overlay("F","#72edb5",a.primitive);
      } else {
        add("F(x) ≈","∫ de "+fmt(g.from)+" à x de f(t) dt · calcul numérique sur un intervalle continu");
        overlay("F ≈","#72edb5",null,approxPrimitive(f,g));
      }
    }
    if (g.area) {
      const v=integral(f,g.from,g.to);
      const area=integral(t=>Math.abs(f(t)),Math.min(g.from,g.to),Math.max(g.from,g.to));
      add("∫ de "+fmt(g.from)+" à "+fmt(g.to), finite(v)&&finite(area)
        ? (a.F!==null?"F("+fmt(g.to)+") − F("+fmt(g.from)+") ≈ ":"≈ ")+fmt(v)+"   ·   aire géométrique ≈ "+fmt(area)
        : "Domaine ou convergence à vérifier. Aucune valeur fiable.");
      r.shade=finite(v)&&finite(area);
    }
    if (g.roots) mark("Zéros ≈",zeros(f,lo,hi).map(v=>[v,0]));
    if (g.extrema && a.slope) {
      const h=(hi-lo)*1e-5;
      const candidates=zeros(a.slope,lo,hi).filter(v=>a.slope(v-h)*a.slope(v+h)<0);
      mark("Minimums locaux ≈",candidates.filter(v=>a.slope(v+h)>0).map(v=>[v,f(v)]));
      mark("Maximums locaux ≈",candidates.filter(v=>a.slope(v+h)<0).map(v=>[v,f(v)]));
    }
    if (g.crossings) series.forEach((other,i)=>{
      if (other.fn && i!==g.active && g.series[i].visible)
        mark("Avec "+g.series[i].name+" ≈",zeros(v=>f(v)-other.fn(v),lo,hi).map(v=>[v,f(v)]));
    });
    for(let i=0;i<=20;i++) {
      const z=g.from+(g.to-g.from)*i/20;
      tables.push([z,f(z),a.slope?.(z),a.second?.(z)]);
    }
    r.headers=["x","f(x)","f′(x)","f″(x)"];
  } else if (a.at) {
    add("Pour t = "+fmt(x),pair(a.at(x)));
    if (a.at(x).every(finite)) markers.push(a.at(x));
    r.headers=["t","x(t)","y(t)"];
    for(let i=0;i<=60;i++) {
      const z=s.start+(s.end-s.start)*i/60;
      tables.push([z,...a.at(z)]);
    }
  } else if (s.kind==="points") {
    const n=s.points.length;
    r.headers=[g.xLabel||"x",g.yLabel||"y"];
    tables.push(...s.points);
    if (n) {
      const avg=i=>s.points.reduce((v,p)=>v+p[i],0)/n;
      const ys=s.points.map(p=>p[1]).sort((a,b)=>a-b);
      const avgY=avg(1);
      const sy=Math.sqrt(ys.reduce((v,y)=>v+(y-avgY)**2,0)/n);
      add(n+" points","G ≈ "+pair([avg(0),avgY])+"   ·   σᵧ ≈ "+fmt(sy));
      add("Ordonnées","min "+fmt(ys[0])+"   ·   médiane "+fmt((ys[(n-1)>>1]+ys[n>>1])/2)+"   ·   max "+fmt(ys[n-1]));
    }
    if(s.fit!=="none") {
      if(a.fit) {
        add("Ajustement","y ≈ "+a.fit.formula+"   ·   R² ≈ "+fmt(a.fit.r2,5));
        overlay("Ajustement","#ffbe74",a.fit.fn);
      } else add("Ajustement","Vérifiez les abscisses et le nombre de points. Le modèle exponentiel exige y > 0.");
    }
  } else {
    const n=Math.max(s.start,Math.min(s.end,Math.round(x))), p=a.points[n-s.start];
    add(s.kind==="explicit"?"u(n)":"u(n + 1)",s.expr+"   ·   u("+n+") = "+fmt(p[1]));
    if(finite(p[1])) markers.push(p);
    let sum=0;
    for (const [j,v] of a.points) {
      sum+=v;
      tables.push([j,v,sum]);
    }
    r.headers=["n","u(n)","Σ u(k)"];
    add("Σ de "+s.start+" à "+s.end,fmt(sum));
    const diffs=a.points.slice(1).map((p,i)=>p[1]-a.points[i][1]);
    if(diffs.length) add("Sur ces rangs",diffs.every(v=>v===0)?"Constante":diffs.every(v=>v>=0)?"Croissante":
      diffs.every(v=>v<=0)?"Décroissante":"Non monotone ou valeurs manquantes");
    if (s.kind==="recurrence"&&g.cobweb) {
      try {
        const recur=evaluator(parse(s.expr,"uabc"),g);
        const stair=[[s.initial,0]];
        for(let i=1;i<a.points.length;i++) {
          const u=a.points[i-1][1], v=a.points[i][1];
          stair.push([u,v],[v,v]);
        }
        r.stair=stair;
        markers.length=0;
        overlay("y = x","#c0a1ff",v=>v);
        overlay("y = g(x)","#ffbe74",v=>recur(0,v));
        mark("Points fixes ≈",zeros(v=>recur(0,v)-v,g.xmin,g.xmax).map(v=>[v,v]));
      } catch {add("Escalier","Utilisez une récurrence sans dépendance explicite en n.");}
    }
  }
  return r;
}
