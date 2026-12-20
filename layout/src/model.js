// millimetres, +Y up. Pad vectors and asymmetric body bounds are measured at the INPUT rotation.
export const round = x => Math.round(x * 1e6) / 1e6
export const norm = a => ((a % 360) + 360) % 360
export function check(ok, message) { if (!ok) throw new Error(message) }
export const rotate = (x,y,t) => [[x,y],[-y,x],[-x,-y],[y,-x]][t]
export const isGround = n => /^(?:GND|AGND|DGND|PGND|VSS|0V|GND_[A-Z0-9_]+)$/i.test(n)
export const isPower = n => /^(?:[+]?(\d+V\d*|\d+\.\d+V)|V(?:CC|DD|BUS|BAT|IN|OUT|REF|DDA|CCA)[A-Z0-9_.+-]*|AVDD|DVDD)$/i.test(n)
const rect = a => Array.isArray(a) && a.length===4 && a.every(Number.isFinite) && a[2]>a[0] && a[3]>a[1]
const pinKey = (ref,pin) => ref+'.'+pin
const natural = (x,y) => x.localeCompare(y,'en',{numeric:true})
export const defaults = {gap:0.38, edge:0.4, grid:0.25, fixed:[], keepouts:[], groups:[], pairs:[], zones:{}, weights:{}, turns:{}, padding:{}, routing:{}, electrical:{}, floorplan:{}}

export function model(b, custom={}) {
  for(const k of Object.keys(custom)) check(Object.hasOwn(defaults,k),'未知约束字段 '+k)
  const r={...defaults,...custom}
  check(rect(b.bounds) && b.units==='mm' && b.parts?.length>0,'板框、单位或器件表无效')
  check([r.gap,r.edge,r.grid].every(x=>Number.isFinite(x)&&x>=0)&&r.grid>=0.01,'间距/网格无效')
  check(r.keepouts.every(rect),'禁布矩形无效')
  const cfg=r.floorplan, keys=['flip','blocks','roles','separation','passes','maxTrials','maxGrowth','extraVias','align']
  check(cfg&&typeof cfg==='object'&&!Array.isArray(cfg)&&Object.keys(cfg).every(k=>keys.includes(k)),'floorplan 参数错误')
  const flip=cfg.flip??[]
  check(flip==='passives'||Array.isArray(flip)&&flip.every(s=>typeof s==='string'),'flip 必须是位号数组或 passives')
  for(const [key,lo,hi] of [['separation',0,100],['passes',1,12],['maxTrials',1,120],['extraVias',0,25],['maxGrowth',0,.5],['align',0,20]])
    if(Object.hasOwn(cfg,key))check(Number.isFinite(cfg[key])&&cfg[key]>=lo&&cfg[key]<=hi&&(!['passes','maxTrials','extraVias'].includes(key)||Number.isInteger(cfg[key])),'无效 floorplan.'+key)
  const names=new Set(), lookup=new Map(), nets=new Map(), pins=new Map()
  const parts=[...b.parts].sort((a,b)=>natural(a.ref,b.ref)).map((p,i)=>{
    const {ref,x,y,angle,box}=p
    check(typeof ref==='string' && ref.length && !names.has(ref) && rect(box) && [x,y,angle].every(Number.isFinite),'位号重复或几何不完整 '+ref)
    names.add(ref); lookup.set(ref,i)
    check(Array.isArray(p.pads) && typeof p.locked==='boolean' && [1,2].includes(p.layer),'锁定状态、板面或焊盘不完整 '+ref)
    const bothSides=!!p.tht||!p.pads.length||p.pads.some(q=>q.layer!=null&&q.layer!==p.layer)||/^(J|P|CN|CON|USB|MH|H|SW|ANT|FID|BT|BZ|KEY|S)\d/i.test(ref)
    const eligible=!bothSides&&!p.locked&&!r.fixed.includes(ref)
    const canFlip=eligible&&(flip==='passives'?/^[RCL]\d/i.test(ref)&&p.pads.length===2:flip.includes(ref))
    if(Array.isArray(flip)&&flip.includes(ref))check(canFlip,'固定、通孔、机械或混合层器件不允许翻面 '+ref)
    const fixed=!eligible||(p.layer!==1&&!canFlip)
    const turns=fixed?[0]:(Object.hasOwn(r.turns,ref)?r.turns[ref]:[0,1,2,3])
    check(Array.isArray(turns)&&turns.length&&turns.every(x=>[0,1,2,3].includes(x)),'旋转列表错误 '+ref)
    const pad=Object.hasOwn(r.padding,ref)?r.padding[ref]:0
    check(Number.isFinite(pad)&&pad>=0,'封装留白无效 '+ref)
    const zone=Object.hasOwn(r.zones,ref)?r.zones[ref]:null
    if(zone) check(rect(zone),'区域无效 '+ref)
    const variants=[0,1,2,3,4,5,6,7].map(k=>{
      const t=k%4,s=k<4?1:-1
      const [a,c]=rotate(s*box[0],box[1],t),[d,e]=rotate(s*box[2],box[3],t)
      return {box:[Math.min(a,d)-pad,Math.min(c,e)-pad,Math.max(a,d)+pad,Math.max(c,e)+pad],
        pads:p.pads.map(q=>rotate(s*q.dx,q.dy,t))}
    })
    const links=[]
    p.pads.forEach((q,k)=>{
      check([q.dx,q.dy].every(Number.isFinite)&&typeof q.net==='string','焊盘数据无效 '+ref)
      const pin={i,k,ref,pin:q.pin,net:q.net}
      const key=pinKey(ref,q.pin)
      pins.set(key,pins.has(key)?null:pin)
      if(!q.net) return
      if(!nets.has(q.net)) nets.set(q.net,[])
      nets.get(q.net).push(pin)
      links.push(pin)
    })
    return {...p,bothSides,canFlip,fixed:!!fixed,turns,zone,variants,links,i,area:(box[2]-box[0])*(box[3]-box[1])}
  })
  for(const ref of [...r.fixed,...(Array.isArray(flip)?flip:[]),...Object.keys(r.zones),...Object.keys(r.padding),...Object.keys(r.turns)]) check(names.has(ref),'规则位号不存在 '+ref)
  for(const [n,w] of Object.entries(r.weights))check(nets.has(n)&&Number.isFinite(w)&&w>=0,'网络权重无效 '+n)
  const initial=parts.map(p=>({x:p.x,y:p.y,t:0}))
  const groups=r.groups.map(g=>{
    check(Array.isArray(g)&&g.length>=2&&g.every(x=>names.has(x)),'分组有误 '+g)
    return g.map(k=>lookup.get(k))
  })
  const pairs=r.pairs.map(({a,b,weight=6,max})=>{
    check(pins.get(a)&&pins.get(b)&&Number.isFinite(weight)&&weight>0&&(max===undefined||(Number.isFinite(max)&&max>0)),'焊盘约束无效或有同名焊盘 '+a+' / '+b)
    return {a:pins.get(a),b:pins.get(b),weight,max,kind:'指定'}
  })
  // Infer functional groups using low-fanout signal nets. Never assume a cap is a bypass just from C*.
  const hubs=parts.filter(p=>/^U\d/i.test(p.ref)&&p.pads.length>=4)
  const clusters=new Map(hubs.map(p=>[p.ref,[]]))
  for(const small of parts.filter(p=>!p.fixed&&p.pads.length<=4&&!hubs.includes(p))) {
    const rail=small.links.find(q=>isPower(q.net))
    const decap=/^C\d/i.test(small.ref)&&rail&&small.links.some(q=>isGround(q.net))
    let best=null
    for(const a of small.links) {
      if(isGround(a.net)|| (isPower(a.net)&&!decap))continue
      for(const b of nets.get(a.net)){
        if(!clusters.has(b.ref))continue
        const d=Math.hypot(small.x-parts[b.i].x,small.y-parts[b.i].y)
        const value=100/nets.get(a.net).length - 0.02*d
        if(!best||value>best.value)best={a,b,value}
      }
    }
    if(!best)continue
    const {a,b}=best
    clusters.get(b.ref).push(small.ref)
    if(!pairs.some(q=>q.a.i===small.i||q.b.i===small.i))
      pairs.push({a,b,weight:decap?7:/^(Y|X)\d/i.test(small.ref)?5:1.4,kind:decap?'电源去耦候选':'信号邻近'})
  }
  const edges=[]
  for(const [n,v] of nets){
    if(v.length<2)continue
    const w=Object.hasOwn(r.weights,n)?r.weights[n]:isGround(n)?0:isPower(n)?0.35:1
    if(w)edges.push({n,v,w})
  }
  check(edges.length||pairs.length||groups.length,'没有有效的信号网或焊盘约束')
  return {r,parts,edges,pairs,groups,initial,bounds:b.bounds,clusters:Object.fromEntries(clusters)}
}

export const face=(p,o)=>o.layer??p.layer
export const variant=(p,o)=>p.variants[o.t+(face(p,o)!==p.layer?4:0)]
export const angleOf=(p,o)=>norm((face(p,o)!==p.layer?-p.angle:p.angle)+o.t*90)
export const padLayer=(p,o,q)=>q.layer===12||p.tht&&q.layer==null?12:
  q.layer!=null&&q.layer!==p.layer?q.layer:face(p,o)
export const blocks=(p,o,q,v)=>p.bothSides||q.bothSides||face(p,o)===face(q,v)
export function boxOf(p,o){
  const b=variant(p,o).box
  return [o.x+b[0],o.y+b[1],o.x+b[2],o.y+b[3]]
}
export function pinAt(m,poses,pin){
  const o=poses[pin.i],v=variant(m.parts[pin.i],o).pads[pin.k]
  return [o.x+v[0],o.y+v[1]]
}
export function inside(b,r,d=0){
  return b[0]>=r[0]+d-1e-7 && b[1]>=r[1]+d-1e-7 && b[2]<=r[2]-d+1e-7 && b[3]<=r[3]-d+1e-7
}
export const hit=(a,b,d)=>a[2]+d>b[0]+1e-7 && a[0]<b[2]+d-1e-7 && a[3]+d>b[1]+1e-7 && a[1]<b[3]+d-1e-7
export function fits(m,i,b,boxes){
  const {r,parts,bounds}=m, p=parts[i]
  if(!inside(b,bounds,r.edge)||(p.zone&&!inside(b,p.zone))||r.keepouts.some(k=>hit(k,b,r.gap)))return false
  for(let j=0;j<boxes.length;j++)if(i!==j&&boxes[j]&&hit(boxes[j],b,r.gap))return false
  return true
}
export function audit(m,poses){
  const {parts,r,bounds}=m, issues=[], boxes=[]
  check(poses.length===parts.length,'位姿数量不符')
  for(const [i,p] of parts.entries()){
    const o=poses[i]
    check(o&&[o.x,o.y].every(Number.isFinite)&&[0,1,2,3].includes(o.t),'无效位姿 '+p.ref)
    const b=boxOf(p,o)
    if(![1,2].includes(face(p,o))||face(p,o)!==p.layer&&!p.canFlip)issues.push(p.ref+' 不允许的层变动')
    if(p.fixed&&(p.x!==o.x||p.y!==o.y||o.t!==0))issues.push(p.ref+' 固定件被移动')
    if(!p.turns.includes(o.t))issues.push(p.ref+' 角度不允许')
    if(!inside(b,bounds,r.edge))issues.push(p.ref+' 越过板边退让')
    if(p.zone&&!inside(b,p.zone))issues.push(p.ref+' 超出指定区域')
    if(r.keepouts.some(k=>hit(k,b,r.gap)))issues.push(p.ref+' 占用禁布区')
    boxes.forEach((a,j)=>{if((r.floorplan.flip===undefined||blocks(p,o,parts[j],poses[j]))&&hit(a,b,r.gap))issues.push(p.ref+' / '+parts[j].ref+' 间距不足')})
    boxes.push(b)
  }
  for(const d of distances(m,poses))if(d.max!==undefined&&d.mm>d.max+1e-6)issues.push(d.name+' 超出最大距离')
  return issues
}
export function distances(m,poses){
  return m.pairs.map(({a,b,kind,max})=>{
    const [x,y]=pinAt(m,poses,a),[u,v]=pinAt(m,poses,b)
    return {name:pinKey(a.ref,a.pin)+' ↔ '+pinKey(b.ref,b.pin),kind,max,mm:round(Math.hypot(x-u,y-v))}
  })
}
