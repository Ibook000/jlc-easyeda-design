import {solve,metrics} from './solver.js'
import {model,check,round,audit} from './model.js'
import {config,trialRoute} from './router.js'

const compare=(a,b)=>a.route.missed-b.route.missed||
  Number(a.route.exhausted)-Number(b.route.exhausted)||a.jointCost-b.jointCost||a.score.cost-b.score.cost
const key=a=>JSON.stringify(a)
const summary=c=>({missed:c.route.missed,vias:c.route.viaCount,mm:c.route.mm,hot:c.route.hotCount,cost:c.jointCost})
// Official feedback must refer to the original capture. Use measured via burden per net
// to steer a new offline optimization, without importing routes or inferring connectivity from DRC.
export function feedbackFrom(report,native,hash){
  check(report?.state==='completed'&&report.partial===false&&report.measurements&&
    report.session===native.session&&report.version===native.version&&
    report.captureHash===hash&&report.target?.doc===native.snapshot.target.doc&&
    report.target?.project===native.snapshot.target.project,'布线报告未完成或与原始采集不匹配')
  const valid=new Set(native.snapshot.parts.flatMap(p=>p.pads.map(q=>q.net)))
  const nets=report.measurements.nets
  check(Array.isArray(nets)&&nets.every(n=>typeof n.name==='string'&&Number.isSafeInteger(n.vias)&&n.vias>=0),'网络过孔统计无效')
  return Object.fromEntries(nets.filter(n=>n.name&&valid.has(n.name)&&n.vias>0)
    .map(n=>[n.name,round(1+Math.min(1,n.vias*.2))]))
}
function priorities(m,c,bias){
  const pressure=new Map()
  for(const n of c.route.stats){
    const v=(1000*n.missed+5*n.vias+Math.max(0,n.mm-n.direct)+.03*n.mm)*bias(n.name)/Math.sqrt(n.refs.length)
    for(const ref of n.refs)pressure.set(ref,(pressure.get(ref)||0)+v)
  }
  const priority=p=>{
    const {x,y}=c.poses[p.i]
    let score=pressure.get(p.ref)||0
    for(const {b:[l,b,r,t],density} of c.route.hot)
      score+=density*12/(1+Math.hypot(x-(l+r)/2,y-(b+t)/2))
    for(const {a,b} of c.route.failed){
      // Also nudge obstacles along the failed air line, even with two fixed endpoints.
      const u=b[0]-a[0],v=b[1]-a[1]
      const k=Math.max(0,Math.min(1,((x-a[0])*u+(y-a[1])*v)/(u*u+v*v||1)))
      score+=180/(1+Math.hypot(x-a[0]-k*u,y-a[1]-k*v))
    }
    return score
  }
  return m.parts.filter(p=>!p.fixed).map(p=>({p,value:priority(p)})).sort((a,b)=>b.value-a.value)
}
export function improve(m,initial,opt={}){
  const cfg=config(m.r.routing),probes=opt.probes??cfg.probes
  check(Number.isInteger(probes)&&probes>=0&&probes<=250,'probes 需为 0 到 250 之间的整数')
  const weights=opt.feedback||{},bias=name=>Object.hasOwn(weights,name)?weights[name]:1
  const visited=new Set()
  function evaluate(c){
    visited.add(key(c.poses))
    return routed(m,c,cfg,bias)
  }
  const pool=initial.map(evaluate),reference=pool[0],history=[]
  pool.sort(compare)
  const shortlist=pool.slice(0,3)
  let best=pool[0],tested=0
  while(tested<probes){
    const start=best,queue=[]
    for(const {p} of priorities(m,start,bias)){
      const i=p.i,prev=start.poses[i],legal=[]
      function add(dx,dy,t){
        const a=start.poses.slice()
        a[i]={x:round(prev.x+dx*m.r.grid),y:round(prev.y+dy*m.r.grid),t}
        if(visited.has(key(a))||audit(m,a).length)return
        const score=metrics(m,a)
        legal.push({source:'反馈微调 '+p.ref,poses:a,score})
      }
      for(const t of p.turns)if(t!==prev.t)add(0,0,t)
      for(const d of [1,2,4,8])for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]])add(d*x,d*y,prev.t)
      if(legal.length){
        legal.sort((a,b)=>a.score.cost-b.score.cost)
        // Alternate conservative steps with a rotation or a longer jump.
        const groups=[[],[],[]]
        for(const candidate of legal){
          const o=candidate.poses[i]
          const far=Math.hypot(o.x-prev.x,o.y-prev.y)>=m.r.grid*3
          groups[o.t!==prev.t?2:far?1:0].push(candidate)
        }
        const order=[],offset=Math.floor(tested/10)%3
        while(order.length<legal.length)for(let j=0;j<3;j++){
          const list=groups[(j+offset)%3]
          if(list.length)order.push(list.shift())
        }
        queue.push(order)
      }
      if(queue.length>=10)break
    }
    if(!queue.length)break
    // Round-robin over implicated parts so a large IC cannot consume the entire probe budget.
    let count=0
    while(count<10&&tested<probes&&queue.length){
      const batch=queue.shift(),next=batch.shift()
      if(batch.length)queue.push(batch)
      const c=evaluate(next)
      count++;tested++
      shortlist.push(c);shortlist.sort(compare)
      if(shortlist.length>3)shortlist.pop()
      if(compare(c,best)<0)best=c
    }
    if(start!==best){
      const i=best.poses.findIndex((o,j)=>o!==start.poses[j])
      history.push({tested,ref:m.parts[i].ref,from:start.poses[i],to:best.poses[i],
        before:summary(start),after:summary(best)})
    }
  }
  return {reference,candidates:shortlist,cooptimization:{...cfg,probes,tested,initial:pool.length,
    selected:pool[0].source,ranked:summary(pool[0]),history,feedback:weights}}
}
export function jointSolve(board,rules={},opt={}){
  const base=solve(board,rules,opt)
  if(opt.placementOnly)return base
  return {...base,...improve(model(board,rules),base.candidates,opt)}
}

export function routed(m,c,cfg,bias,priority){
    const route=trialRoute(m,c.poses,priority)
    const wire=route.stats.reduce((v,n)=>v+bias(n.name)*(n.mm+2*cfg.viaCost*n.vias),0)
    return {...c,route,jointCost:round(wire+1.5*route.hotCount+.45*c.score.cost)}
}
