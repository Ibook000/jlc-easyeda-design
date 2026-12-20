import {jointSolve,routed} from './coroute.js'
import {model,boxOf,fits,hit,pinAt,audit,round,check} from './model.js'
import {metrics} from './solver.js'
import {detect,label} from './circuits.js'
import {measure} from './electrical.js'

const id=a=>JSON.stringify(a)
const compare=(a,b)=>a.route.missed-b.route.missed||Number(a.route.exhausted)-Number(b.route.exhausted)||
  a.smartCost-b.smartCost||a.jointCost-b.jointCost
function targets(d){
  const byPart=new Map()
  function add(q,t){
    if(!byPart.has(q.i))byPart.set(q.i,[])
    byPart.get(q.i).push([q,t])
  }
  for(const c of d.caps){add(c.positive,c.pin);add(c.negative,c.g)}
  for(const b of d.bucks){
    add(b.sw,b.s);add(b.output.signal,b.out)
    for(const f of b.feedback)add(f,b.fb)
  }
  for(const x of [...d.clocks,...d.diffs])for(const a of x.arms){
    add(a.pad,a.pin)
    for(const load of a.loads||[]){add(load,a.pad);add(load,a.pin)}
    if(!a.loads)add(a.pin,a.pad)
  }
  return byPart
}

// Generate proposals around the actual pin, not the footprint center. Discard every
// illegal pose before computing expensive route feedback. Round-robin by component.
function proposals(m,d,anchors,c,seen){
  const a=c.poses,boxes=m.parts.map((p,i)=>boxOf(p,a[i])),grid=m.r.grid
  const snap=x=>round(Math.round(x/grid)*grid)
  const batches=[]
  const dirs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]
  for(const [i,pairs] of anchors){
    const p=m.parts[i],o=a[i]
    if(p.fixed)continue
    const choices=[],unique=new Set()
    function consider(x,y,t){
      const next={x:snap(x),y:snap(y),t},signature=id(next)
      if(unique.has(signature))return
      unique.add(signature)
      const nb=boxOf(p,next)
      if(!fits(m,i,nb,[]))return
      const poses=a.slice();poses[i]=next
      const conflict=m.parts.filter(q=>q.i!==i&&hit(nb,boxes[q.i],m.r.gap))
      let companion='',penalty=0
      // An otherwise good placement often competes with a small passive. Move the
      // blocker to the vacated site or a nearby edge, never through an immovable part.
      if(conflict.length){
        const q=conflict[0]
        if(conflict.length>1||q.fixed||q.area>p.area*2||q.pads.length>4)return
        const j=q.i,old=a[j],remaining=boxes.slice()
        remaining[i]=nb
        let alt=Infinity,chosen
        for(const turn of q.turns){
          const [l,b,r,t]=q.variants[turn].box,g=m.r.gap
          const locations=[[o.x,o.y],[Math.floor((nb[0]-g-r)/grid)*grid,old.y],[Math.ceil((nb[2]+g-l)/grid)*grid,old.y],
            [old.x,Math.floor((nb[1]-g-t)/grid)*grid],[old.x,Math.ceil((nb[3]+g-b)/grid)*grid]]
          for(const [u,v] of locations){
            const candidate={x:snap(u),y:snap(v),t:turn}
            if(!fits(m,j,boxOf(q,candidate),remaining))continue
            const move=Math.hypot(u-old.x,v-old.y)+Number(old.t!==turn)*.25
            if(move>=alt)continue
            poses[j]=candidate
            if(audit(m,poses).length)continue
            alt=move;chosen=candidate
          }
        }
        if(!chosen)return
        poses[j]=chosen;penalty=.12*alt;companion=' + '+q.ref
      }
      if(seen.has(id(poses))||audit(m,poses).length)return
      const loss=measure(m,poses,d).cost+.04*Math.hypot(x-o.x,y-o.y)+penalty
      choices.push({poses,loss,ref:p.ref+companion})
    }
    for(const t of p.turns){
      consider(o.x,o.y,t)
      for(const [x,y] of dirs)for(const step of [1,2,4])consider(o.x+grid*x*step,o.y+grid*y*step,t)
      for(const [q,other] of pairs){
        const [tx,ty]=pinAt(m,a,other),[dx,dy]=p.variants[t].pads[q.k]
        const [l,b,r,h]=boxes[other.i],[x0,y0,x1,y1]=p.variants[t].box,g=m.r.gap
        const left=Math.floor((l-g-x1)/grid)*grid,right=Math.ceil((r+g-x0)/grid)*grid
        const top=Math.ceil((h+g-y0)/grid)*grid,bottom=Math.floor((b-g-y1)/grid)*grid
        // Slide along all four sides of the target footprint and try both pad-facing orientations.
        for(const k of [-4,-2,-1,0,1,2,4]){
          for(const x of [left,right])consider(x,ty-dy+grid*k,t)
          for(const y of [bottom,top])consider(tx-dx+grid*k,y,t)
        }
      }
    }
    if(choices.length){
      choices.sort((a,b)=>a.loss-b.loss)
      const unique=[],later=[]
      for(const item of choices){
        const q=item.poses[i]
        const near=unique.some(prev=>prev.poses[i].t===q.t&&Math.hypot(q.x-prev.poses[i].x,q.y-prev.poses[i].y)<.8)
        if(near)later.push(item)
        else unique.push(item)
      }
      batches.push([...unique,...later])
    }
  }
  batches.sort((a,b)=>a[0].loss-b[0].loss)
  const out=[]
  for(let j=0;j<12&&out.length<12;j++)for(const list of batches)if(list[j])out.push(list[j])
  return out.slice(0,12)
}

export function refine(m,base,opt={}){
  const start=base.candidates[0],d=detect(m,start.poses),anchors=targets(d)
  const probes=opt.electricalProbes??d.probes
  check(Number.isInteger(probes)&&probes>=0&&probes<=250,'电气微调预算必须为 0–250 之间的整数')
  const weights=opt.feedback||{},bias=name=>Object.hasOwn(weights,name)?weights[name]:1
  const decorate=c=>{
    const electrical=measure(m,c.poses,d,c.route)
    return {...c,electrical,smartCost:round(.36*c.jointCost+electrical.cost)}
  }
  const priority=[]
  function critical(u,v){
    if(!priority.some(p=>p.net===u.net))priority.push({net:u.net,from:label(u),to:label(v)})
  }
  for(const item of [...d.clocks,...d.diffs])for(const arm of item.arms)critical(arm.pin,arm.pad)
  for(const b of d.bucks){critical(b.s,b.sw);critical(b.input.pin,b.input.positive)}
  const reroute=c=>decorate(routed(m,c,base.cooptimization,bias,priority))
  const control=priority.length&&probes?reroute(start):null
  const reference=decorate(start),seen=new Set(base.candidates.map(c=>id(c.poses)))
  const history=[],rejected={routing:0},pool=[reference]
  const accept=c=>{
    const b=reference.route,r=c.route
    if(r.exhausted&&!b.exhausted||r.missed>b.missed)return false
    if(r.failed.some(f=>priority.some(q=>f.net===q.net)&&!b.failed.some(g=>f.net===g.net)))return false
    if(r.missed<b.missed)return true
    if(r.viaCount>b.viaCount+d.extraVias||r.mm>b.mm*1.05+.000001)return false
    if(r.failed.some(x=>!b.failed.some(y=>x.net===y.net)))return false
    for(const key of ['clock','diff'])if(c.electrical[key].some((t,i)=>{
      const old=reference.electrical[key][i]
      return t.vias>old.vias||old.paths.every(Number.isFinite)&&t.paths.every(Number.isFinite)&&
        Math.max(...t.paths)>Math.max(...old.paths)+.00001||old.mismatch!==null&&(t.mismatch===null||t.mismatch>old.mismatch+.25)
    }))return false
    return true
  }
  if(control&&accept(control)&&compare(control,reference)<0)pool[0]=control
  if(anchors.size&&probes>0)for(const c of base.candidates.slice(1)){
    const candidate=decorate(c)
    if(accept(candidate))pool.push(candidate)
  }
  pool.sort(compare)
  let tested=0,economy=reference
  function track(c){
    if(c.route.missed<economy.route.missed||c.route.missed===economy.route.missed&&
       (c.route.viaCount<economy.route.viaCount||c.route.viaCount===economy.route.viaCount&&compare(c,economy)<0))economy=c
  }
  pool.forEach(track)
  while(anchors.size&&tested<probes){
    const best=pool[0],batch=proposals(m,d,anchors,best,seen)
    if(!batch.length)break
    for(const {poses,ref} of batch){
      const sig=id(poses)
      if(seen.has(sig))continue
      if(tested>=probes)break
      seen.add(sig);tested++
      const proposal={source:'电气微调 '+ref,score:metrics(m,poses),poses}
      const c=priority.length?reroute(proposal):decorate(routed(m,proposal,base.cooptimization,bias))
      if(!accept(c)){rejected.routing++;continue}
      track(c);pool.push(c)
    }
    pool.sort(compare)
    if(pool.length>3)pool.length=3
    if(pool[0]!==best)history.push({tested,source:pool[0].source,from:best.smartCost,to:pool[0].smartCost})
  }
  if(!anchors.size||probes===0)pool.push(...base.candidates.slice(1).map(decorate))
  // Keep a lower-via alternative available when the electrical winner spends extra vias.
  if(anchors.size&&probes&&economy.route.missed===pool[0].route.missed&&economy.route.viaCount<pool[0].route.viaCount&&
      !pool.some(c=>id(c.poses)===id(economy.poses))){
    if(pool.length===3)pool.pop()
    pool.push(economy);pool.sort(compare)
  }
  return {...base,reference,candidates:pool,analysis:{version:'0.3.0',baseline:'0.2.0',
    control:control?{vias:control.route.viaCount,mm:control.route.mm,missed:control.route.missed,electrical:control.electrical}:null,
    extraVias:d.extraVias,modules:d.modules,warnings:d.warnings,probes,tested,rejected,history}}
}

export function smartSolve(board,rules={},opt={}){
  const m=model(board,rules)
  if(!opt.legacy&&!opt.placementOnly)detect(m) // Validate before an expensive solve.
  const base=jointSolve(board,rules,opt)
  if(opt.legacy||opt.placementOnly)return base
  return refine(m,base,opt)
}
