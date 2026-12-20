import {padLayer,pinAt,round} from './model.js'
import {label} from './circuits.js'

const diff=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])
const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])
export function hull(points){
  const sorted=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1])
  function side(a){
    const list=[]
    for(const p of a){
      while(list.length>=2&&cross(list.at(-2),list.at(-1),p)<=0)list.pop()
      list.push(p)
    }
    return list.slice(0,-1)
  }
  return side(sorted).concat(side(sorted.reverse()))
}
export function area(points){
  const h=hull(points)
  let s=0
  for(let i=2;i<h.length;i++)s+=Math.abs(cross(h[0],h[i-1],h[i]))
  return s/2
}
// Reconstruct routed branches so a load capacitor's spur is not counted as
// part of the MCU-to-crystal path. Grid vias have zero projected length.
export function branches(m,a,route){
  const h=route.pitch,cache=new Map()
  const snap=p=>p.map((v,i)=>Math.round((v-m.bounds[i])/h))
  const layer=p=>padLayer(m.parts[p.i],a[p.i],m.parts[p.i].pads[p.k])
  const key=(x,y,z)=>[x,y,z].join()
  const terminal=p=>key(...snap(pinAt(m,a,p)),layer(p)===12?1:layer(p))
  function graph(n){
    if(cache.has(n))return cache.get(n)
    const g=new Map()
    function add(u,v,w){
      if(!g.has(u))g.set(u,new Map())
      if(!g.has(v))g.set(v,new Map())
      g.get(u).set(v,w);g.get(v).set(u,w)
    }
    const bridge=pt=>add(key(...pt,1),key(...pt,2),0)
    for(const r of route.runs)if(r.net===n){
      for(let j=1;j<r.points.length;j++){
        let [x,y]=snap(r.points[j-1]),[u,v]=snap(r.points[j])
        const len=Math.max(Math.abs(x-u),Math.abs(y-v)),dx=Math.sign(u-x),dy=Math.sign(v-y)
        for(let k=0;k<len;k++,x+=dx,y+=dy)add(key(x,y,r.layer),key(x+dx,y+dy,r.layer),h*Math.hypot(dx,dy))
      }
    }
    for(const v of route.vias)if(v.net===n)bridge(snap(v.at))
    for(const p of m.parts)for(const q of p.links)if(q.net===n&&layer(q)===12)bridge(snap(pinAt(m,a,q)))
    cache.set(n,g)
    return g
  }
  return (p,q)=>{
    if(p.net!==q.net||route.failed.some(f=>f.net===p.net))return null
    const g=graph(p.net),start=terminal(p),target=terminal(q),dist=new Map([[start,0]]),todo=[start]
    for(let i=0;i<todo.length;i++){
      const u=todo[i]
      for(const [v,d] of g.get(u)||[]){
        const length=dist.get(u)+d
        if(length<(dist.get(v)??Infinity)-1e-8){dist.set(v,length);todo.push(v)}
      }
    }
    return dist.has(target)?round(dist.get(target)):null
  }
}

export function measure(m,a,circuit,route=null){
  const point=p=>pinAt(m,a,p),d=(p,q)=>diff(point(p),point(q))
  const branch=route?branches(m,a,route):()=>null
  const result={decoupling:[],buck:[],clock:[],diff:[],cost:0}
  const stats=new Map((route?.stats||[]).map(n=>[n.name,n]))
  for(const c of circuit.caps){
    const {pin,g,positive:p,negative:n}=c,supply=d(pin,p),back=d(g,n)
    const trace=branch(pin,p),groundTrace=branch(g,n)
    result.decoupling.push({name:label(pin)+' ↔ '+label(p),source:c.source,ground:label(g)+' ↔ '+label(n),
      refs:[pin.ref,p.ref],nets:[pin.net,n.net],supply:round(supply),back:round(back),trace,groundTrace,
      segments:[[point(pin),point(p)],[point(g),point(n)]]})
    // Do not overweight long ground-tree detours on a board that might use a plane.
    result.cost+=4.8*supply+1.8*back+1.2*(trace??supply)+0.15*(groundTrace??back)
  }
  for(const b of circuit.bucks){
    const {pin,g,positive,negative}=b.input
    const points=[pin,positive,negative,g].map(point),mm2=area(points)
    const sw=d(b.s,b.sw),out=d(b.out,b.output.signal),legs=[d(pin,positive),d(g,negative)]
    const fb=b.feedback.map(p=>d(b.fb,p)).reduce((s,x)=>s+x,0)
    const sep=b.feedback.length?Math.min(...b.feedback.flatMap(q=>[d(q,b.s),d(q,b.sw)])):null
    result.buck.push({name:pin.ref+' / '+positive.ref,refs:[pin.ref,positive.ref,b.s.ref,b.sw.ref,b.output.ref,...b.feedback.map(p=>p.ref)],
      nets:[pin.net,g.net,b.sw.net,b.out.net],hull:hull(points),legs:legs.map(round),leadSum:round(legs[0]+legs[1]),area:round(mm2),sw:round(sw),output:round(out),
      fbSeparation:sep===null?null:round(sep),segments:[[point(b.s),point(b.sw)],[point(b.out),point(b.output.signal)]]})
    result.cost+=0.7*mm2+2*(legs[0]+legs[1])+3*Math.max(...legs)+3.5*sw+2*out+1.1*fb+(sep===null?0:3*Math.max(0,3-sep))+
      2*(stats.get(b.sw.net)?.mm??sw)+6*(stats.get(b.sw.net)?.vias??0)
  }
  for(const [kind,items] of [['clock',circuit.clocks],['diff',circuit.diffs]])for(const {arms} of items){
    const geo=arms.map(t=>d(t.pin,t.pad)),paths=arms.map(t=>branch(t.pin,t.pad))
    const loads=arms.flatMap(t=>(t.loads||[]).map(p=>[t.pad,p]))
    const lengths=loads.map(([p,q])=>d(p,q)),nets=arms.map(t=>t.pin.net)
    const pathsOK=paths.every(Number.isFinite),routeMM=pathsOK?paths:geo
    const delta=Math.abs(geo[0]-geo[1]),mismatch=Math.abs(routeMM[0]-routeMM[1])
    const vias=nets.reduce((s,n)=>s+(stats.get(n)?.vias||0),0)
    const allLength=nets.map((n,i)=>stats.get(n)?.mm??geo[i])
    const segments=[...arms.map(q=>[point(q.pin),point(q.pad)]),...loads.map(g=>g.map(point))]
    const [p,q]=segments
    const crossed=cross(...p,q[0])*cross(...p,q[1])<0&&cross(...q,p[0])*cross(...q,p[1])<0
    result[kind].push({name:kind==='clock'?arms[0].pad.ref+' / '+arms[0].pin.ref:nets.join(' / '),
      refs:[arms[0].pin.ref,arms[0].pad.ref,...loads.map(l=>l[1].ref)],nets,segments,
      geo:geo.map(round),paths,delta:round(delta),mismatch:pathsOK?round(mismatch):null,
      loadMM:lengths.map(round),networkMM:allLength.map(round),vias,crossed})
    result.cost+=2*(geo[0]+geo[1])+3*delta+2.5*lengths.reduce((s,v)=>s+v,0)+
      (lengths.length===2?Math.abs(lengths[0]-lengths[1])*1.5:0)+
      1.3*(allLength[0]+allLength[1])+6*mismatch+10*vias+(crossed?12:0)
  }
  result.cost=round(result.cost)
  return result
}
