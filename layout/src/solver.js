import {face,variant,angleOf,isGround,isPower,model,round,boxOf,pinAt,distances,audit,check,fits,norm} from './model.js'

function rng(seed){
  let x=seed|0
  return ()=>{x=(Math.imul(x,1664525)+1013904223)|0;return (x>>>0)/4294967296}
}
const pick=(a,r)=>a[Math.floor(r()*a.length)]
function span(m,a,edge){
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity
  for(const pin of edge.v){
    const o=a[pin.i], [x,y]=variant(m.parts[pin.i],o).pads[pin.k]
    x0=Math.min(x0,x+o.x);x1=Math.max(x1,x+o.x)
    y0=Math.min(y0,y+o.y);y1=Math.max(y1,y+o.y)
  }
  return x1-x0+y1-y0
}
function terms(m){
  const all=[],local=m.parts.map(()=>[])
  function add(ids,fn){
    all.push(fn)
    for(const i of new Set(ids))local[i].push(fn)
  }
  for(const e of m.edges)add(e.v.map(v=>v.i),a=>span(m,a,e)*e.w)
  for(const p of m.pairs)add([p.a.i,p.b.i],a=>{
    const [x,y]=pinAt(m,a,p.a),[u,v]=pinAt(m,a,p.b)
    const d=Math.hypot(u-x,v-y)
    return d*p.weight + (p.max!==undefined && d>p.max ? 1000+500*(d-p.max) : 0)
  })
  for(const g of m.groups)for(const i of g.slice(1))
    add([i,g[0]],a=>2*Math.hypot(a[i].x-a[g[0]].x,a[i].y-a[g[0]].y))
  for(const p of m.parts)if(!p.fixed)add([p.i],a=>{
    const o=a[p.i]
    return 0.028*Math.hypot(o.x-p.x,o.y-p.y)+(o.t?0.06:0)
  })
  return {all,local}
}
function sum(f,a){let v=0; for(const g of f)v+=g(a);return v}
// Manhattan minimum spanning tree per small signal net. This is a routing proxy only.
export function ratsnest(m,a){
  const lines=[]
  for(const e of m.edges){
    if(isGround(e.n)||isPower(e.n)||e.v.length>24)continue
    const rest=e.v.map(p=>pinAt(m,a,p)),used=[rest.pop()]
    while(rest.length){
      let d=Infinity,start,k
      for(const u of used)for(let j=0;j<rest.length;j++){
        const r=Math.abs(u[0]-rest[j][0])+Math.abs(u[1]-rest[j][1])
        if(r<d){d=r;start=u;k=j}
      }
      const end=rest.splice(k,1)[0]
      used.push(end)
      if(d>1e-6)lines.push({n:e.n,start,end})
    }
  }
  return lines
}
const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1])
function crossings(lines){
  let score=0
  for(let i=1;i<lines.length;i++)for(let j=0;j<i;j++){
    if(lines[i].n===lines[j].n)continue
    const {start:a,end:b}=lines[i], {start:c,end:d}=lines[j]
    if(orient(a,b,c)*orient(a,b,d)<-1e-9&&orient(c,d,a)*orient(c,d,b)<-1e-9)score++
  }
  return score
}
export function metrics(m,a){
  const cross=crossings(ratsnest(m,a))
  return {
    hpwl:round(m.edges.reduce((s,e)=>s+span(m,a,e),0)),
    crossings:cross,cost:round(sum(terms(m).all,a)+cross*3),
    pairs:distances(m,a),issues:audit(m,a),
    moved:a.filter((o,i)=>o.x!==m.parts[i].x||o.y!==m.parts[i].y||o.t!==0||face(m.parts[i],o)!==m.parts[i].layer).length
  }
}
function search(m,cost,seed,steps,trial){
  const {parts,initial,r,bounds}=m, rand=rng(seed)
  const movable=parts.filter(p=>!p.fixed).sort((a,b)=>b.area-a.area)
  const a=initial.map(v=>({...v})), boxes=parts.map((p,i)=>p.fixed?boxOf(p,a[i]):null)
  const snap=x=>round(Math.round(x/r.grid)*r.grid)
  const pos=(x,y,t)=>({x:snap(x),y:snap(y),t})
  function anywhere(p) {
    const [x,y,u,v]=p.zone||bounds
    return pos(x+rand()*(u-x),y+rand()*(v-y),pick(p.turns,rand))
  }
  // Repair imported piles or out-of-board footprints before any annealing.
  for(const p of movable){
    const i=p.i
    let o=a[i],b=boxOf(p,o)
    let valid=p.turns.includes(o.t)&&fits(m,i,b,boxes)
    if(!valid || (trial>0&&cost.local[i].length>1)){
      const limit=valid?24:2500
      for(let k=0;k<limit;k++){
        const candidate=anywhere(p), box=boxOf(p,candidate)
        if(fits(m,i,box,boxes)){o=candidate;b=box;valid=true;break}
      }
    }
    if(!valid)return null
    boxes[i]=b;a[i]=o
  }
  if(!movable.length)return a
  let total=sum(cost.all,a),best=total,bestPose=a.slice()
  const peers=parts.map(()=>[])
  for(const e of m.edges)if(e.v.length<=12)for(const v of e.v)
    for(const u of e.v)if(u.i!==v.i)peers[v.i].push(u.i)
  for(const {a,b} of m.pairs){
    peers[a.i].push(b.i,b.i,b.i);peers[b.i].push(a.i,a.i,a.i)
  }
  function attempt(i,next,temp){
    const prev=a[i], p=parts[i], b=boxOf(p,next)
    if(!fits(m,i,b,boxes))return false
    const before=sum(cost.local[i],a)
    a[i]=next
    const delta=sum(cost.local[i],a)-before
    if(delta < -1e-8 || (temp>0 && rand()<Math.exp(-delta/temp))){
      boxes[i]=b;total+=delta
      if(total<best-1e-8){best=total;bestPose=a.slice()}
      return true
    }
    a[i]=prev
    return false
  }
  // Also move coherent subcircuits as one unit to escape local minima.
  const blocks=[...m.groups,...m.pairs.map(z=>[z.a.i,z.b.i])]
  for(const [key,refs] of Object.entries(m.clusters)){
    const ids=parts.filter(p=>p.ref===key||refs.includes(p.ref)).map(p=>p.i)
    blocks.push(ids)
  }
  const free=blocks.filter(g=>g.length>1&&new Set(g).size===g.length&&g.every(i=>!parts[i].fixed))
  function shift(g,dx,dy,temp){
    const prev=g.map(i=>a[i]),old=g.map(i=>boxes[i])
    for(const i of g)boxes[i]=null
    let legal=true
    for(const i of g){
      const o=a[i],next={x:round(o.x+dx),y:round(o.y+dy),t:o.t}
      const b=boxOf(parts[i],next)
      if(!fits(m,i,b,boxes)){legal=false;break}
      boxes[i]=b;a[i]=next
    }
    if(legal){
      const now=sum(cost.all,a)
      if(now<total-1e-8||(temp>0&&rand()<Math.exp((total-now)/temp))){
        total=now
        if(total<best-1e-8){best=total;bestPose=a.slice()}
        return
      }
    }
    g.forEach((i,k)=>{a[i]=prev[k];boxes[i]=old[k]})
  }
  const diameter=Math.hypot(bounds[2]-bounds[0],bounds[3]-bounds[1])
  for(let k=0;k<steps;k++){
    const f=k/steps,p=pick(movable,rand),i=p.i,o=a[i]
    if(free.length&&rand()<0.1){
      const rad=Math.max(2*r.grid,diameter*0.15*(1-f))
      shift(pick(free,rand),snap((2*rand()-1)*rad),snap((2*rand()-1)*rad),5*(1-f)**2)
      continue
    }
    const h=rand(), t=rand()<0.32?pick(p.turns,rand):o.t
    let next
    if(h<0.11)next=anywhere(p)
    else if(h<0.21)next={x:o.x,y:o.y,t:pick(p.turns,rand)}
    else {
      const near=h<0.53&&peers[i].length
      const j=near?pick(peers[i],rand):i,base=a[j]
      const radius=near?Math.sqrt(parts[j].area)+Math.sqrt(p.area)+2:Math.max(1.6*r.grid,diameter*0.23*(1-f)**2)
      next=pos(base.x+(2*rand()-1)*radius,base.y+(2*rand()-1)*radius,t)
    }
    attempt(i,next,Math.min(12,diameter*0.11)*Math.pow(0.003,f))
  }
  a.splice(0,a.length,...bestPose); total=best
  for(const p of parts)boxes[p.i]=boxOf(p,a[p.i])
  // Polish all four rotations and swap sides of obstacles in a fixed order.
  for(const d of [8,4,2,1,1])for(const p of movable){
    const {x,y}=a[p.i]
    for(const t of p.turns)for(let u=-1;u<=1;u++)for(let v=-1;v<=1;v++)
      attempt(p.i,pos(x+u*r.grid*d,y+v*r.grid*d,t),0)
  }
  for(const d of [4,2,1])for(const g of free)for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1]])
    shift(g,u*d*r.grid,v*d*r.grid,0)
  return bestPose
}
export function solve(board,rules={},opt={}){
  const m=model(board,rules), cost=terms(m)
  const {seed=73,trials=5,steps=Math.min(90000,Math.max(5500,m.parts.length*550))}=opt
  check(Number.isInteger(trials)&&trials>0&&trials<=50&&Number.isInteger(steps)&&steps>=1&&steps<=1000000&&Number.isInteger(seed),'搜索参数无效')
  const candidates=[],before=metrics(m,m.initial),reasons=new Set()
  function consider(a,source){
    const score=metrics(m,a)
    if(score.issues.length){score.issues.forEach(x=>reasons.add(x));return}
    if(candidates.some(c=>JSON.stringify(c.poses)===JSON.stringify(a)))return
    candidates.push({source,score,poses:a})
  }
  consider(m.initial,'原布局')
  for(let i=0;i<trials;i++){
    const a=search(m,cost,seed+i*7919,steps,i)
    if(a)consider(a,'搜索 '+(i+1))
  }
  candidates.sort((a,b)=>a.score.cost-b.score.cost||a.score.moved-b.score.moved)
  check(candidates.length,'未找到满足全部约束的布局。请核查板框、间距、分区及锁定器件。'+[...reasons].slice(0,5).join('，'))
  return {board,rules,settings:{seed,trials,steps},before,clusters:m.clusters,candidates:candidates.slice(0,3)}
}
export function moves(m,a){
  const failures=audit(m,a)
  check(!failures.length,failures.join('，'))
  return m.parts.flatMap((p,i)=>{
    const {x,y,t}=a[i]
    if(x===p.x&&y===p.y&&t===0&&face(p,a[i])===p.layer)return []
    return [{ref:p.ref,id:p.id,x,y,angle:angleOf(p,a[i]),layer:face(p,a[i]),originalLayer:p.layer,before:[p.x,p.y,p.angle]}]
  })
}
