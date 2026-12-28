import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parse,evaluator,derivative,primitive,formula} from '../src/frontend/account-pages/workspace/expression.js';
import {integral,zeros,sequence,pointData,regression,makeSeries} from '../src/frontend/account-pages/workspace/graph-math.js';
import {analyse} from '../src/frontend/account-pages/workspace/graph-analysis.js';
import {graphDocument} from '../src/frontend/lib/graph-document.js';

const near=(actual,expected,tolerance=1e-6)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} should be within ${tolerance} of ${expected}`);

test('safe expression grammar evaluates conventions and differentiates composite functions',()=>{
  const params={a:2,b:-1,c:3};
  near(evaluator(parse('sin(pi/2)+2x+a'),params)(2),7);
  near(evaluator(derivative(parse('sin(x^2)')))(1),2*Math.cos(1));
  near(evaluator(derivative(parse('x^x')))(2),2**2*(Math.log(2)+1),1e-10);
  assert.match(formula(derivative(parse('sqrt(x)'))),/sqrt/);
  assert.throws(()=>parse('globalThis.process.exit()'),/Expression incorrecte/);
  assert.throws(()=>parse('sin(x);fetch(1)'),/Expression incorrecte/);
});

test('symbolic primitives, numerical quadrature and singularities are distinguished',()=>{
  const f=evaluator(parse('x^2+sin(x)'));
  const F=primitive(parse('x^2+sin(x)'));
  const anti=evaluator(F);
  near(anti(1)-anti(0),1/3+1-Math.cos(1));
  near(integral(x=>x*x,0,1),1/3,1e-7);
  assert.ok(Number.isNaN(integral(x=>1/x,-1,1)));
  assert.ok(Number.isNaN(integral(x=>Math.tan(x),1,2)));
  assert.equal(primitive(parse('sin(x^2)')),null);
  assert.equal(primitive(parse('1/x'))[0],'ln');
  near(f(0),0);
});

test('root finder detects crossing and even-multiplicity zeros without treating a pole as a root',()=>{
  const roots=zeros(x=>x*x-1,-2,2);
  assert.equal(roots.length,2);
  near(roots[0],-1,1e-6);near(roots[1],1,1e-6);
  const even=zeros(x=>(x-.123)**2,-1,1);
  assert.equal(even.length,1);near(even[0],.123,1e-4);
  assert.deepEqual(zeros(x=>1/x,-1,1),[]);
});

test('manual points accept French decimals and reject malformed or oversized data',()=>{
  assert.deepEqual(pointData('x ; y\n0,5 ; 1,25\n1,5 ; 2,75'),[[.5,1.25],[1.5,2.75]]);
  assert.deepEqual(pointData('0,5 1,25\n1,5 2,75'),[[.5,1.25],[1.5,2.75]]);
  assert.throws(()=>pointData('x ; y\n0 ; 1 ; 2'),/incorrecte/);
  assert.throws(()=>pointData(Array.from({length:1001},(_,i)=>`${i};${i}`).join('\n')),/Maximum/);
});

test('linear, quadratic and exponential regressions preserve their intended scale',()=>{
  const linear=regression([[0,1],[1,3],[2,5],[3,7]],'linear');
  assert.ok(linear);near(linear.fn(8),17);near(linear.r2,1,1e-12);
  const quadratic=regression([[-2,9],[-1,3],[0,1],[1,3],[2,9]],'quadratic');
  assert.ok(quadratic);near(quadratic.fn(3),19,1e-10);
  const exponential=regression([[0,2],[1,4],[2,8],[3,16]],'exponential');
  assert.ok(exponential);near(exponential.fn(4),32,1e-8);near(exponential.r2,1,1e-10);
  assert.equal(regression([[0,1],[0,2]],'linear'),null);
});

test('explicit and recurrent sequence computations are bounded and stable',()=>{
  const explicit=sequence({kind:'explicit',expr:'n^2-3n+1',start:0,end:4},{});
  assert.deepEqual(explicit,[[0,1],[1,-1],[2,-1],[3,1],[4,5]]);
  const recur=sequence({kind:'recurrence',expr:'(u+2/u)/2',start:0,end:8,initial:3},{});
  near(recur.at(-1)[1],Math.sqrt(2),1e-6);
  assert.throws(()=>sequence({kind:'recurrence',expr:'1/(u-2)',start:0,end:8,initial:2},{}),/non définie/);
});

test('analysis exposes numerical derivatives, limits, secants and variations',()=>{
  const g=graphDocument({version:1,title:'Essai',description:'',xLabel:'x',yLabel:'f(x)',xmin:-2,xmax:2,ymin:-2,ymax:2,a:1,b:0,c:0,probe:1,probe2:2,from:-1,to:1,grid:true,axes:true,active:0,derivative:true,second:true,primitive:true,area:true,tangent:true,secant:true,limits:true,roots:true,extrema:true,inflections:true,variation:true,crossings:false,join:false,cobweb:false,series:[{kind:'function',name:'f',color:'#61e3ff',visible:true,expr:'min(x^2;3)',start:null,end:null}]});
  const result=analyse(g);
  const derivativeLine=result.lines.find(row=>row[0]==="f′(x)");
  assert.match(derivativeLine[1],/différences finies/);
  near(Number(derivativeLine[1].match(/≈ ([^ ]+)/)?.[1]),2,1e-4);
  assert.ok(result.lines.some(row=>row[0]==="Sécante"));
  assert.ok(result.lines.some(row=>row[0]==="Variations"));
  assert.ok(result.overlays.some(row=>row.name==="Tangente"));
  const singular=analyse({...g,series:[{...g.series[0],expr:'1/x'}],probe:0,roots:false,extrema:false,inflections:false,variation:false,secant:false,area:false,primitive:false,tangent:false,derivative:false,second:false});
  assert.ok(singular.lines.some(([name,value])=>name==="Limite à gauche"&&value.includes("−∞")));
  assert.ok(singular.lines.some(([name,value])=>name==="Limite à droite"&&value.includes("+∞")));
});

test('graph document validates bounds and keeps version-one documents forward compatible',()=>{
  const old={version:1,title:'Ancien graphique',description:'',xLabel:'x',yLabel:'f(x)',xmin:-1,xmax:1,ymin:-1,ymax:1,a:1,b:0,c:0,probe:0,from:0,to:1,grid:true,axes:true,active:0,derivative:false,second:false,primitive:false,area:false,tangent:false,roots:false,extrema:false,crossings:false,join:false,cobweb:false,series:[{kind:'function',name:'f',color:'#61e3ff',visible:true,expr:'x'}]};
  const normalized=graphDocument(old);
  assert.equal(normalized.probe2,0);
  assert.equal(normalized.secant,false);
  assert.throws(()=>graphDocument({...old,xmax:old.xmin}),/Graphique invalide/);
});
