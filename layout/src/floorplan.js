import {check,round,isPower,isGround,face,boxOf,angleOf} from './model.js'

const classes=['analog','digital','power','interface','mixed','other']
const center=b=>[(b[0]+b[2])/2,(b[1]+b[3])/2]
export const delta=(a,b)=>Math.hypot(Math.max(0,a[0]-b[2],b[0]-a[2]),Math.max(0,a[1]-b[3],b[1]-a[3]))
const analog=n=>/^(?:ADC|DAC|AIN|AOUT|ANALOG|VREF|MIC|SENSE|INP|INN|OPAMP)/i.test(n)
const digital=n=>/^(?:D[0-9]|GPIO|PWM|UART|SCK|SDA|SCL|MISO|MOSI|CLK|SWD|USB|CAN|ETH|TX|RX|SPI|MDI|I2C|DATA|BOOT|RST|DIG)/i.test(n)
const axis=(p,o)=>(angleOf(p,o)%180)
const hub=p=>/^(?:U|IC)\d/i.test(p.ref)
const passive=p=>/^[RCLD]\d/i.test(p.ref)&&p.pads.length===2
export const roles={analog:'模拟',digital:'数字',power:'电源',interface:'接口',mixed:'混合信号',other:'通用'}
export function zones(m,signals){
  const {parts,r,bounds}=m,{blocks={},roles:manual={}}=r.floorplan
  for(const obj of [blocks,manual])check(obj&&typeof obj==='object'&&!Array.isArray(obj),'blocks 和 roles 需要对象')
  const byRef=new Map(parts.map(p=>[p.ref,p.i])),links=parts.map(()=>new Map())
  const index=name=>{check(byRef.has(name),'分区位号不存在 '+name);return byRef.get(name)}
  const wire=(a,b,w)=>{
    if(a===b)return
    for(const [i,j] of [[a,b],[b,a]])links[i].set(j,w+(links[i].get(j)||0))
  }
  for(const e of m.edges){
    if(isGround(e.n)||isPower(e.n)||e.v.length>20)continue
    const ids=[...new Set(e.v.map(q=>q.i))]
    ids.forEach((i,k)=>ids.slice(k+1).forEach(j=>wire(i,j,3*e.w/(ids.length-1))))
  }
  for(const g of m.groups)for(const j of g.slice(1))wire(g[0],j,6)
  for(const q of m.pairs)if(q.kind==='指定')wire(q.a.i,q.b.i,12)
  for(const t of signals.caps)wire(t.pin.i,t.positive.i,8)
  for(const c of [...signals.diffs,...signals.clocks])for(const a of c.arms){
    wire(a.pin.i,a.pad.i,6)
    for(const load of a.loads||[])wire(load.i,a.pad.i,8)
  }
  for(const b of signals.bucks){wire(b.s.i,b.sw.i,12);wire(b.out.i,b.output.signal.i,10)}
  const own=parts.map(()=>-1),groups=[]
  function make(key,ids){
    const group={key,ids:[],id:groups.length}
    groups.push(group)
    for(const i of ids)attach(group.id,i)
  }
  function attach(k,i){
    check(own[i]===-1,'同一器件属于多个分区 '+parts[i].ref)
    own[i]=k;groups[k].ids.push(i)
  }
  for(const [key,refs] of Object.entries(blocks)){
    check(key.trim()&&Array.isArray(refs)&&refs.length,'空分区 '+key)
    make(key,refs.map(index))
  }
  for(const p of parts)if(hub(p)&&own[p.i]<0)make(p.ref,[p.i])
  const pending=new Set(parts.filter(p=>own[p.i]<0).map(p=>p.i))
  // Expand IC seeds through weighted low-fanout links. Supply rails never merge islands.
  while(pending.size){
    const wave=[]
    for(const i of pending){
      const weights=new Map()
      for(const [j,w] of links[i])if(own[j]>=0)weights.set(own[j],(weights.get(own[j])||0)+w)
      const best=[...weights].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]
      if(best)wave.push([i,best[0]])
    }
    if(!wave.length){
      const candidates=[...pending].filter(i=>links[i].size)
      if(!candidates.length){make('其他器件',[...pending]);break}
      const i=candidates.sort((a,b)=>links[b].size-links[a].size)[0]
      make(parts[i].ref,[i]);pending.delete(i)
    }
    for(const [i,k] of wave){attach(k,i);pending.delete(i)}
  }
  for(const [ref,v] of Object.entries(manual)){index(ref);check(classes.includes(v),'未知功能类型 '+v)}
  const kind=parts.map(p=>{
    if(Object.hasOwn(manual,p.ref))return manual[p.ref]
    const ns=p.links.map(q=>q.net)
    if(signals.bucks.some(b=>b.s.i===p.i||b.sw.i===p.i)||ns.some(n=>/^(SW|LX|PHASE)\d*$/i.test(n)))return 'power'
    if(ns.some(analog))return ns.some(digital)?'mixed':'analog'
    if(ns.some(n=>/^(?:CAN|USB|ETH|MDI)/i.test(n)))return 'interface'
    if(ns.some(digital)||/^[XY]\d/.test(p.ref))return 'digital'
    return 'other'
  })
  for(const g of groups){
    const list=g.ids.map(i=>parts[i])
    const root=list.find(hub)||list.find(p=>p.fixed)||list[0]
    g.hub=root.i;g.kind=kind[root.i]
    if(g.kind==='other')g.kind=g.ids.map(i=>kind[i]).find(k=>k!=='other')||'other'
    for(const i of g.ids)if(kind[i]==='other'&&!Object.hasOwn(manual,parts[i].ref)&&!parts[i].bothSides)kind[i]=g.kind
    g.area=list.reduce((s,p)=>s+(Math.sqrt(p.area)+r.gap*2)**2,0)
    const anchors=list.filter(p=>p.fixed||p.zone)
    const pts=(anchors.length?anchors:[root]).map(p=>p.zone&&!p.fixed?center(p.zone):[p.x,p.y])
    g.target=[0,1].map(d=>pts.reduce((s,pt)=>s+pt[d],0)/pts.length)
    g.refs=list.map(p=>p.ref)
  }
  const total=gs=>gs.reduce((s,g)=>s+g.area,0)
  // Balanced recursive bisection. Prefer cuts that separate anchors without severing strong connections.
  function split(gs,box){
    if(gs.length===1){gs[0].rect=box.map(round);return}
    let best
    for(const ax of [0,1]){
      const ordered=gs.slice().sort((u,v)=>u.target[ax]-v.target[ax]||u.id-v.id)
      let mass=0,cut=0
      const left=new Set(),scope=new Set(gs.map(g=>g.id)),area=total(gs)
      for(let j=0;j<ordered.length-1;j++){
        const g=ordered[j]
        mass+=g.area;left.add(g.id)
        for(const i of g.ids)for(const [k,w] of links[i])if(own[k]!==g.id&&scope.has(own[k]))cut+=left.has(own[k])?-w:w
        const ratio=mass/area,span=box[ax+2]-box[ax],side=box[3-ax]-box[1-ax]
        const pos=box[ax]+ratio*span
        const miss=Math.max(0,g.target[ax]-pos,pos-ordered[j+1].target[ax])
        const cost=3*Math.abs(.5-ratio)+.04*cut+.85*side/span+3*miss/span
        if(!best||cost<best.cost)best={cost,pos,ax,l:ordered.slice(0,j+1),r:ordered.slice(j+1)}
      }
    }
    const a=box.slice(),b=box.slice()
    a[best.ax+2]=b[best.ax]=best.pos
    split(best.l,a);split(best.r,b)
  }
  split(groups,bounds)
  const peers=parts.map(()=>[]),separate=parts.map(()=>[])
  for(const p of parts)for(const q of parts)if(p.i!==q.i){
    if(own[p.i]===own[q.i]&&passive(p)&&passive(q)&&p.ref[0]===q.ref[0]&&Math.abs(p.area/q.area-1)<.2)peers[p.i].push(q.i)
    if(kind[p.i]==='analog'&&['digital','interface','power'].includes(kind[q.i])||
       kind[q.i]==='analog'&&['digital','interface','power'].includes(kind[p.i]))separate[p.i].push(q.i)
  }
  return {groups,own,links,kind,peers,separate,separation:r.floorplan.separation??3,align:r.floorplan.align??1.5}
}
export function deviation(rect,x,y){
  return Math.hypot(Math.max(rect[0]-x,0,x-rect[2]),Math.max(rect[1]-y,0,y-rect[3]))
}
export function alignment(m,a,z,i){
  const p=m.parts[i],o=a[i]
  let near=Infinity,val=null
  for(const j of z.peers[i]){
    const q=m.parts[j],v=a[j]
    if(!v||face(p,o)!==face(q,v))continue
    const dx=Math.abs(o.x-v.x),dy=Math.abs(o.y-v.y),dist=Math.hypot(dx,dy)
    if(dist>=near)continue
    near=dist
    val=Math.min(2,dx,dy)+(Math.abs(axis(p,o)-axis(q,v))<1e-5?0:1)
  }
  return val
}
export function assess(m,a,z){
  let outside=0,spill=0,span=0,misalignment=0,aligned=0,series=0,minimum=Infinity,shortfall=0,violations=0
  const flipped=[],areas=[],boxes=m.parts.map((p,i)=>boxOf(p,a[i]))
  for(const g of z.groups){
    const movable=g.ids.filter(i=>!m.parts[i].fixed)
    let n=0
    for(const i of movable){
      const o=a[i],root=a[g.hub],v=deviation(g.rect,o.x,o.y)
      if(v>1e-5)n++
      spill+=v;span+=Math.hypot(root.x-o.x,root.y-o.y)
      const al=alignment(m,a,z,i)
      if(al!==null){series++;misalignment+=al;if(al<1e-5)aligned++}
      if(face(m.parts[i],o)!==m.parts[i].layer)flipped.push(m.parts[i].ref)
    }
    outside+=n;areas.push({key:g.key,kind:g.kind,name:roles[g.kind],rect:g.rect,refs:g.refs,movable:movable.length,outside:n})
  }
  for(let i=0;i<a.length;i++)for(const j of z.separate[i])if(i<j){
    const v=delta(boxes[i],boxes[j]);minimum=Math.min(minimum,v)
    if(v+1e-6<z.separation){shortfall+=z.separation-v;violations++}
  }
  const cost=1.6*spill+.42*span+misalignment*z.align+5*shortfall+.6*flipped.length
  return {areas,flipped,outside,spill:round(spill),span:round(span),aligned,series,misalignment:round(misalignment),
    separation:z.separation,minGap:Number.isFinite(minimum)?round(minimum):null,violations,cost:round(cost)}
}
