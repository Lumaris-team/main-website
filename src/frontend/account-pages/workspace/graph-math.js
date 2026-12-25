import { parse,evaluator,derivative,primitive,formula,add,mul,pow } from "./expression.js";

// Adaptive Simpson integration, with an evaluation budget and no extrapolation
// through poles. Non-convergence is reported instead of returning a fake zero.
export function integral(f,a,b,eps=1e-8,limit=12000) {
  if (a===b) return 0;
  let left=limit;
  function split(a,b,l,m,r,err,depth) {
    if ((left-=2)<0 || !Number.isFinite(l+m+r)) return NaN;
    const c=(a+b)/2, p=f((a+c)/2), q=f((c+b)/2);
    const old=(b-a)*(l+4*m+r)/6;
    const val=(b-a)*(l+4*p+2*m+4*q+r)/12;
    if (!Number.isFinite(val)) return NaN;
    if (Math.abs(val-old)<=15*(err+1e-12*Math.abs(val))) return val+(val-old)/15;
    if (!depth) return NaN;
    const first=split(a,c,l,p,m,err/2,depth-1);
    return Number.isFinite(first) ? first+split(c,b,m,q,r,err/2,depth-1) : NaN;
  }
  let sum=0;
  for (let i=0;i<13;i++) {
    const x=a+(b-a)*i/13, z=i===12 ? b : a+(b-a)*(i+1)/13;
    sum+=split(x,z,f(x),f((x+z)/2),f(z),eps/13,19);
    if (!Number.isFinite(sum)) return NaN;
  }
  return sum;
}

export function zeros(f,lo,hi,steps=600) {
  const values=[], h=(hi-lo)/steps;
  if (!(h>0)) return values;
  function keep(x) {
    if (Math.abs(f(x))<1e-7 && (!values.length || Math.abs(values.at(-1)-x)>h*1e-4)) values.push(x);
  }
  let x=lo, y=f(x), prev=NaN;
  for (let i=1;i<=steps && values.length<50;i++) {
    const z=lo+h*i, w=f(z);
    if (Number.isFinite(y) && Number.isFinite(w)) {
      if (y===0 && w!==0) keep(x);
      else if (y*w<0) {
        let a=x,b=z;
        for (let j=0;j<52;j++) {
          const mid=(a+b)/2, v=f(mid);
          if (!Number.isFinite(v)) { a=b=NaN; break; }
          if (y*v<=0) b=mid; else a=mid;
        }
        keep((a+b)/2);
      } else if (prev*y>0 && y*w>0 && Math.abs(y)<Math.min(Math.abs(w),Math.abs(prev))) {
        // Even multiplicity: minimise |f| near a sampled local minimum.
        let a=x-h,b=z;
        for(let j=0;j<43;j++) {
          const d=(b-a)/3;
          if (Math.abs(f(a+d))<Math.abs(f(b-d))) b-=d; else a+=d;
        }
        keep((a+b)/2);
      }
      if (i===steps && w===0 && y!==0) keep(z);
    }
    prev=y; x=z; y=w;
  }
  return values;
}

export function sequence(s,p) {
  const recur=s.kind==="recurrence";
  const f=evaluator(parse(s.expr,recur?"nuabc":"nabc"),p);
  const points=[];
  let u=s.initial;
  for (let n=s.start;n<=s.end;n++) {
    if (!recur) u=f(n);
    if (!Number.isFinite(u)) {
      if (recur) throw Error("Suite non définie au rang "+n+".");
      points.push([n,NaN]);
    } else points.push([n,u]);
    if (recur) u=f(n,u);
  }
  return points;
}

export function pointData(text) {
  const rows=text.trim().split(/\r?\n/).filter(s=>s.trim());
  if (rows.length>1001) throw Error("Maximum 1 000 points par série.");
  const points=[];
  rows.forEach((s,i)=>{
    const sep=s.includes(";") ? ";" : s.includes("\t") ? "\t" : /\s+/.test(s.trim().replace(/,\s+/g,",")) ? /\s+/ : ",";
    const parts=s.trim().split(sep).map(v=>v.trim().replace(",","."));
    if (!i && /^(x|temps|time|abscisse)$/i.test(parts[0])) return;
    if (parts.length!==2 || parts.some(v=>!v || !Number.isFinite(+v) || Math.abs(+v)>1e9))
      throw Error("Ligne "+(i+1)+" incorrecte. Utilisez x ; y.");
    points.push(parts.map(Number));
  });
  if (!points.length || points.length>1000) throw Error("Saisissez entre 1 et 1 000 points.");
  return points;
}

export function regression(points,mode) {
  const n=points.length, quadratic=mode==="quadratic", log=mode==="exponential";
  if (n<(quadratic?3:2) || (log && points.some(p=>p[1]<=0))) return null;
  const mean=arr=>arr.reduce((s,v)=>s+v,0)/n;
  const mx=mean(points.map(p=>p[0])), my=mean(points.map(p=>p[1]));
  const x=points.map(p=>p[0]-mx), y=points.map(p=>log?Math.log(p[1]):p[1]), avg=mean(y);
  const xx=mean(x.map(v=>v*v)), xy=mean(x.map((v,i)=>v*(y[i]-avg)));
  if (!xx) return null;
  let a=0;
  const xxx=mean(x.map(v=>v**3));
  if (quadratic) {
    const det=mean(x.map(v=>(v*v-xx)**2))-xxx*xxx/xx;
    if (det<=Number.EPSILON*xx*xx*16) return null;
    a=(mean(x.map((v,i)=>v*v*(y[i]-avg)))-xy*xxx/xx)/det;
  }
  const b=(xy-a*xxx)/xx, c=avg-a*xx;
  const fn=t=>{ const z=t-mx, val=(a*z+b)*z+c; return log ? Math.exp(val) : val; };
  const error=mean(points.map(([v,w])=>(w-fn(v))**2)), variance=mean(points.map(p=>(p[1]-my)**2));
  const line=add(add(mul(a,pow("x",2)),mul(b-2*a*mx,"x")),c-b*mx+a*mx*mx);
  return {fn, formula:formula(log?["exp",line]:line), r2:variance?1-error/variance:NaN};
}

export function makeSeries(s,g) {
  if (s.kind==="points") return {points:s.points, fit:s.fit==="none"?null:regression(s.points,s.fit)};
  if (s.kind==="explicit" || s.kind==="recurrence") return {points:sequence(s,g)};
  if (s.kind==="polar" || s.kind==="parametric") {
    const f=evaluator(parse(s.expr,"tabc"),g), polar=s.kind==="polar";
    const x=polar?null:evaluator(parse(s.xExpr,"tabc"),g);
    const at=t=>polar ? [f(t)*Math.cos(t),f(t)*Math.sin(t)] : [x(t),f(t)];
    return {at,points:Array.from({length:901},(_,i)=>at(s.start+(s.end-s.start)*i/900))};
  }
  const tree=parse(s.expr);
  const f=evaluator(tree,g);
  const valid=x=>s.start==null || (x>=s.start && x<=s.end);
  const d=derivative(tree), d2=derivative(d), F=primitive(tree);
  const bound=t=>{
    if (t===null) return null;
    const v=evaluator(t,g);
    return x=>valid(x) && Number.isFinite(f(x)) ? v(x) : NaN;
  };
  return {tree,d,d2,F,fn:x=>valid(x)?f(x):NaN, slope:bound(d), second:bound(d2), primitive:bound(F)};
}
