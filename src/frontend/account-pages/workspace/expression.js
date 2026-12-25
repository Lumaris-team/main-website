// Bounded expression grammar shared by manual input and imported graphs.
const functions={
  sin:Math.sin,cos:Math.cos,tan:x=>Math.abs(Math.cos(x))<1e-14?NaN:Math.tan(x),
  asin:Math.asin,acos:Math.acos,atan:Math.atan,sinh:Math.sinh,cosh:Math.cosh,tanh:Math.tanh,
  exp:Math.exp,ln:Math.log,log:Math.log10,sqrt:Math.sqrt,cbrt:Math.cbrt,
  abs:Math.abs,sign:Math.sign,floor:Math.floor,ceil:Math.ceil,round:Math.round,
  "+":(x,y)=>x+y,"-":(x,y)=>x-y,"*":(x,y)=>x*y,"/":(x,y)=>x/y,"^":(x,y)=>x**y,"%":(x,y)=>x%y,
  min:Math.min,max:Math.max
};
const num=Number.isFinite, eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function parse(input,symbols="xabc") {
  if (!input || input.length>240) throw Error("Saisissez une expression de 1 à 240 caractères.");
  let open=false;
  const source=input.toLowerCase().replace(/−/g,"-").replace(/[·×]/g,"*").replace(/÷/g,"/")
    .replace(/π/g,"pi").replace(/√/g,"sqrt").replace(/²/g,"^2").replace(/³/g,"^3")
    .replace(/(\d),(?=\d)/g,"$1.").replace(/\*\*/g,"^").replace(/arc(sin|tan|cos)/g,"a$1")
    .replace(/\|/g,()=> (open=!open) ? "abs(" : ")").replace(/\s+/g,"");
  const parts=source.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|sinh|cosh|tanh|asin|acos|atan|sin|cos|tan|sign|exp|ln|log|sqrt|cbrt|abs|floor|ceil|round|min|max|pi|[a-z()+*/^%;-]/g)||[];
  let i=0;
  const fail=()=>{throw Error("Expression incorrecte près de « "+(parts[i]||"fin")+" ».");};
  if (open || !parts.length || parts.join("")!==source || parts.length>150) fail();
  const take=k=>parts[i]===k && !!++i;
  function atom() {
    const k=parts[i++];
    if (k==="pi" || k==="e" || (k?.length===1 && symbols.includes(k))) return k;
    if (num(Number(k))) return +k;
    if (k==="(" || (/^[a-z]/.test(k) && Object.hasOwn(functions,k))) {
      if (k!=="(" && !take("(")) fail();
      const a=sum();
      if (k==="min" || k==="max") {
        if (!take(";")) fail();
        const b=sum();
        if (!take(")")) fail();
        return [k,a,b];
      }
      if (!take(")")) fail();
      return k==="(" ? a : [k,a];
    }
    i--;fail();
  }
  function power() {
    if (take("-")) return ["*",-1,power()];
    if (take("+")) return power();
    const x=atom();
    return take("^") ? ["^",x,power()] : x;
  }
  function product() {
    let v=power();
    while (i<parts.length && !["+","-",")",";"].includes(parts[i])) {
      if (/^[\d.]/.test(parts[i]) && /^[\d.]/.test(parts[i-1])) fail();
      const k=["*","/","%"].includes(parts[i]) ? parts[i++] : "*";
      v=[k,v,power()];
    }
    return v;
  }
  function sum() {
    let v=product();
    while (["+","-"].includes(parts[i])) v=[parts[i++],v,product()];
    return v;
  }
  const tree=sum();
  if (i!==parts.length) fail();
  return tree;
}
export function evaluator(tree,params={}) {
  function compile(t) {
    if (!Array.isArray(t)) {
      if (t==="u") return (x,u)=>u;
      if (["x","n","t"].includes(t)) return x=>x;
      const v=num(t)?t:t==="pi"?Math.PI:t==="e"?Math.E:params[t]??0;
      return ()=>v;
    }
    const [k,l,r]=t, a=compile(l), f=functions[k];
    if (r===undefined) return (x,u)=>f(a(x,u));
    const b=compile(r);
    return (x,u)=>f(a(x,u),b(x,u));
  }
  const f=compile(tree);
  return (x,u=0)=>{const y=f(x,u);return num(y)?y:NaN;};
}
export const fmt=(n,d=8)=>num(n)?String(+n.toPrecision(d)):"—";
const prec={"+":1,"-":1,"*":2,"/":2,"%":2,"^":3};
export function formula(t,parent=0) {
  if (num(t)) return t<0&&parent>2?"("+fmt(t,12)+")":fmt(t,12);
  if (!Array.isArray(t)) return t==="pi"?"π":t;
  const [k,x,y]=t,p=prec[k];
  if (!p) return k+"("+formula(x)+(y===undefined?"":"; "+formula(y))+")";
  const right=formula(y,p+Number(["-","/","%"].includes(k)));
  const text=k==="*"&&x===-1?"−"+right:formula(x,p+Number(k==="^"))+
    (k==="*"?"·":k==="^"?"^":" "+k+" ")+right;
  return p<parent?"("+text+")":text;
}
function op(k,x,y) {
  if (num(x)&&num(y)) {
    const z=functions[k](x,y);
    if(num(z)) return z;
  }
  if (k==="+"&&x===0) return y;
  if ((k==="+"||k==="-")&&y===0) return x;
  if (k==="-"&&eq(x,y)) return 0;
  if (k==="+"&&eq(x,y)) return mul(2,x);
  if (k==="*"&&(x===0||y===0)) return 0;
  if (k==="*"&&x===1) return y;
  if (k==="*"&&num(y)&&!num(x)) return mul(y,x);
  if (k==="*"&&num(x)&&y[0]==="*"&&num(y[1])&&num(x*y[1])) return mul(x*y[1],y[2]);
  if (["*","/","^"].includes(k)&&y===1) return x;
  if (k==="^"&&y===0) return 1;
  if (k==="/"&&x===0) return 0;
  return [k,x,y];
}
export const add=(a,b)=>op("+",a,b),mul=(a,b)=>op("*",a,b),pow=(a,b)=>op("^",a,b);
const div=(a,b)=>op("/",a,b),sub=(a,b)=>op("-",a,b),neg=x=>mul(-1,x);
const constant=t=>Array.isArray(t)?constant(t[1])&&constant(t[2]):t!=="x";
function diff(t) {
  if (!Array.isArray(t)) return t==="x"?1:0;
  const [k,x,y]=t, dx=diff(x);
  if (y!==undefined) {
    const dy=diff(y);
    switch(k) {
      case "+":return add(dx,dy);
      case "-":return sub(dx,dy);
      case "*":return add(mul(dx,y),mul(x,dy));
      case "/":return dy===0?div(dx,y):div(sub(mul(dx,y),mul(x,dy)),pow(y,2));
      case "^":return dy===0?mul(mul(y,dx),pow(x,sub(y,1))):
        mul(t,add(mul(dy,x==="e"?1:["ln",x]),div(mul(y,dx),x)));
      default:throw Error();
    }
  }
  const base={
    sin:()=>["cos",x],cos:()=>neg(["sin",x]),tan:()=>div(1,pow(["cos",x],2)),
    exp:()=>t,ln:()=>div(1,x),log:()=>div(1,mul(x,["ln",10])),
    sqrt:()=>div(1,mul(2,t)),cbrt:()=>div(1,mul(3,pow(t,2))),
    abs:()=>div(x,["abs",x]),asin:()=>div(1,["sqrt",sub(1,pow(x,2))]),
    acos:()=>neg(div(1,["sqrt",sub(1,pow(x,2))])),atan:()=>div(1,add(1,pow(x,2))),
    sinh:()=>["cosh",x],cosh:()=>["sinh",x],tanh:()=>div(1,pow(["cosh",x],2))
  }[k];
  if (!base) throw Error();
  return mul(dx,base());
}
export function derivative(tree) {
  if (tree==null) return null;
  try {
    const result=diff(tree);
    return JSON.stringify(result).length<12000?result:null;
  } catch {return null;}
}
export function primitive(t) {
  if (constant(t)) return mul(t,"x");
  if (t==="x") return div(pow("x",2),2);
  const [k,x,y]=t;
  if (k==="+"||k==="-") {
    const a=primitive(x),b=primitive(y);
    return a===null||b===null?null:op(k,a,b);
  }
  if (k==="*"||k==="/") {
    if (constant(y)||(k==="*"&&constant(x))) {
      const left=constant(x), value=primitive(left?y:x);
      return value===null?null:op(k,left?x:value,left?value:y);
    }
    const dy=derivative(y);
    if (k==="/") {
      if (eq(x,dy)) return ["ln",["abs",y]];
      if (num(dy)&&dy!==0&&constant(x)) return mul(div(x,dy),["ln",["abs",y]]);
      if (constant(x)&&eq(y,add(1,pow("x",2)))) return mul(x,["atan","x"]);
      return null;
    }
    if (x==="x"&&y==="x") return primitive(pow(x,2));
    for (const [a,b] of [[x,y],[y,x]]) {
      if (Array.isArray(b)&&eq(a,derivative(b[1]))) return baseIntegral(b[0],b[1],b[2]);
    }
    return null;
  }
  if (k==="^"&&constant(x)) {
    const dy=derivative(y);
    if (num(dy)&&dy!==0&&(x==="e"||(num(x)&&x>0&&x!==1))) return div(t,mul(dy,x==="e"?1:["ln",x]));
  }
  const slope=derivative(x);
  if (!num(slope)||slope===0) return null;
  const base=baseIntegral(k,x,y);
  return base===null?null:div(base,slope);
}
function baseIntegral(k,x,y) {
  if (k==="^"&&constant(y)) {
    if (!num(y)&&!(y[0]==="*"&&y[1]===-1&&num(y[2]))) return null;
    const power=evaluator(y)(0)+1;
    return power===0?["ln",["abs",x]]:div(pow(x,power),power);
  }
  const rules={
    exp:()=>["exp",x],sin:()=>neg(["cos",x]),cos:()=>["sin",x],
    sinh:()=>["cosh",x],cosh:()=>["sinh",x],tan:()=>neg(["ln",["abs",["cos",x]]]),
    sqrt:()=>div(mul(2,pow(x,1.5)),3),abs:()=>div(mul(x,["abs",x]),2),
    ln:()=>sub(mul(x,["ln",x]),x),log:()=>div(sub(mul(x,["ln",x]),x),["ln",10])
  };
  return rules[k]?.()??null;
}
