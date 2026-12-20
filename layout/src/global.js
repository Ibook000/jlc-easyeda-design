import {check,model,round,audit,face} from './model.js'
import {config} from './router.js'
import {smartSolve} from './smart.js'
import {metrics} from './solver.js'
import {routed} from './coroute.js'
import {detect,label} from './circuits.js'
import {measure} from './electrical.js'
import {zones,assess} from './floorplan.js'
import {assemble} from './place.js'

const compare=(a,b)=>a.route.missed-b.route.missed||Number(a.route.exhausted)-Number(b.route.exhausted)||
  a.total-b.total||a.route.viaCount-b.route.viaCount
const key=poses=>poses.map(o=>[o.x,o.y,o.t,o.layer||0].join(',')).join(';')
function safe(c,b,f){
  if(!b||key(c.poses)===key(b.poses)&&c.route===b.route)return true
  if(c.route.exhausted&&!b.route.exhausted||c.route.missed>b.route.missed)return false
  if(c.route.failed.some(x=>!b.route.failed.some(y=>x.net===y.net)))return false
  if(c.route.missed<b.route.missed)return true
  if(c.route.mm>b.route.mm*(1+(f.maxGrowth??.04))+1e-5||c.route.viaCount>b.route.viaCount+(f.extraVias??2))return false
  for(const name of ['clock','diff'])for(const [j,t] of c.electrical[name].entries()){
    const before=b.electrical[name][j]
    if(t.vias>before.vias||before.mismatch!==null&&(t.mismatch===null||t.mismatch>before.mismatch+.25||
      Math.max(...t.paths)>Math.max(...before.paths)+.25))return false
  }
  if(c.electrical.buck.some((t,i)=>t.leadSum>b.electrical.buck[i].leadSum+.3))return false
  if(c.electrical.decoupling.some((t,i)=>t.supply>b.electrical.decoupling[i].supply+.6))return false
  return true
}
export function floorSolve(board,rules={},opt={}){
  const {floorplan,...legacyRules}=rules
  if(opt.legacy||opt.v03||opt.placementOnly){
    model(board,rules) // validate user constraints, even when the new search is disabled
    return {...smartSolve(board,legacyRules,opt),rules}
  }
  const m=model(board,rules),f=m.r.floorplan,fast=!!opt.fast||m.parts.length>=64
  const cfg=config(m.r.routing),weights=opt.feedback||{},bias=n=>Object.hasOwn(weights,n)?weights[n]:1
  const initialSignals=detect(m,m.initial,true),z=zones(m,initialSignals)
  const passes=f.passes??(fast?3:4),limit=f.maxTrials??(fast?5:20)
  const stats={passes,trialLimit:limit,tested:0,rejected:0,proposals:0,legal:0,checks:0}
  // The first candidates use only the circuit graph, board, and anchors, with no v0.3 positions.
  function proposal(a,n,d,force=-1){
    const result=assemble(m,z,d,a,n,force)
    if(!result)return null
    for(const k of ['proposals','checks','legal'])stats[k]+=result[k]
    return result.poses
  }
  const starts=[]
  for(let n=0;n<passes;n++){
    const poses=proposal(null,n,initialSignals)
    if(poses)starts.push(poses)
  }
  let prior
  if(!fast||opt.compare)try{prior=smartSolve(board,legacyRules,opt)}catch(e){
    if(!e.message.includes('未找到满足全部约束'))throw e
  }
  const source=prior?.candidates[0]
  const start=source?.poses||(!audit(m,m.initial).length?m.initial:starts[0])
  check(start,'没有可行的全板布局。请检查固定器件、分区、器件间距、允许翻面列表和焊盘距离。')
  const d=detect(m,start,true),priority=[]
  function prefer(u,v){if(!priority.some(k=>k.net===u.net))priority.push({net:u.net,from:label(u),to:label(v)})}
  for(const c of [...d.clocks,...d.diffs])for(const arm of c.arms)prefer(arm.pin,arm.pad)
  for(const c of d.bucks){prefer(c.s,c.sw);prefer(c.input.pin,c.input.positive)}
  function enrich(c){
    const electrical=measure(m,c.poses,d,c.route),layout=assess(m,c.poses,z)
    return {...c,electrical,layout,total:round(.45*c.jointCost+electrical.cost+layout.cost)}
  }
  const build=(poses,source)=>enrich(routed(m,{poses,score:metrics(m,poses),source},cfg,bias,priority))
  const reference=source?enrich(source):build(start,start===m.initial?'输入布局':'首个可行布局')
  const pool=[reference],seen=new Set([key(start)])
  function add(poses,name){
    if(!poses||seen.has(key(poses))||stats.tested>=limit)return
    seen.add(key(poses))
    if(audit(m,poses).length)return
    stats.tested++
    const c=build(poses,name)
    if(!safe(c,reference,f)){stats.rejected++;return}
    pool.push(c);pool.sort(compare)
    if(pool.length>3)pool.pop()
  }
  for(const a of starts)add(a,'按模块构建')
  if(source&&priority.length){
    const control=build(start,'关键网优先')
    if(safe(control,reference,f)&&compare(control,reference)<0){
      const j=pool.indexOf(reference)
      if(j!==-1)pool.splice(j,1)
      pool.push(control);pool.sort(compare);pool.splice(3)
    }
  }
  for(let n=0;n<passes&&stats.tested<limit;n++){
    const leader=pool[0].poses,a=proposal(leader,n,d)
    if(!a)continue
    add(a,'全板微调 '+(n+1))
    if(!fast)for(const g of z.groups){
      const partial=leader.slice()
      for(const i of g.ids)partial[i]=a[i]
      add(partial,'分区微调 '+g.key)
    }
  }
  // A separate flip pass explores a different face even if the top-side arrangement is legal.
  if(!fast)for(const p of m.parts.filter(p=>p.canFlip)){
    if(stats.tested>=limit)break
    add(proposal(pool[0].poses,1,d,p.i),'翻面与移位 '+p.ref)
    const a=pool[0].poses.slice(),o=a[p.i],layer=3-face(p,o)
    for(const t of p.turns){
      const poses=a.slice()
      poses[p.i]={x:o.x,y:o.y,t,...(layer===p.layer?{}:{layer})}
      add(poses,'翻面试放 '+p.ref)
    }
  }
  // A partial routing is useful as a comparison, never as a runner-up to a complete solution.
  const candidates=pool.filter(c=>c.route.missed===pool[0].route.missed&&c.route.exhausted===pool[0].route.exhausted)
  const baseline=source?'0.3.0':start===m.initial?'input':'first'
  const modules=[...d.modules,...reference.layout.areas.map(group=>({kind:'area',name:group.key+' · '+group.name+'区',
    refs:group.refs,nets:[...new Set(group.refs.flatMap(ref=>m.parts.find(p=>p.ref===ref).links.map(q=>q.net)))],
    why:'软分区，固定器件与硬约束优先'}))]
  return {board,rules,before:prior?.before??metrics(m,m.initial),clusters:m.clusters,
    settings:{...(prior?.settings||{}),mode:fast?'fast':'full'},cooptimization:prior?.cooptimization??{...cfg,feedback:weights,tested:0},
    reference,candidates,analysis:{version:'0.4.0',baseline,modules,warnings:d.warnings,tested:stats.tested,
    floor:{...stats,mode:fast?'fast':'full',maxGrowth:f.maxGrowth??.04,extraVias:f.extraVias??2}}}
}
