// A bounded two-layer grid experiment. Its paths are never written as PCB primitives.
import {padLayer,check,round,isGround,pinAt} from './model.js'

export function config(r){
  const def={pitch:0.25,padRadius:0.30,viaCost:3,bendCost:6,budget:400000,probes:90,
    trackWidth:0.2,powerWidth:0.5,copperOz:1,tempRise:10,clearance:0.2,viaDiameter:0.6,viaDrill:0.3,widths:{},currents:{}}
  check(r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).every(k=>Object.hasOwn(def,k)),'试布线配置错误')
  const c={...def,...r}
  for(const [k,lo,hi] of [['pitch',0.05,1],['padRadius',0,1.5],['viaCost',0.1,100],['bendCost',0,20],['budget',1,4000000],['probes',0,250],
    ['trackWidth',0.05,5],['powerWidth',0.05,10],['copperOz',0.5,6],['tempRise',1,100],['clearance',0,5],['viaDiameter',0.15,5],['viaDrill',0.05,4]]) 
    check(Number.isFinite(c[k])&&c[k]>=lo&&c[k]<=hi,'试布线参数不在范围内 '+k)
  check(Number.isInteger(c.budget)&&Number.isInteger(c.probes),'搜索预算必须为整数')
  check(c.viaDrill<c.viaDiameter,'过孔钻孔必须小于外径')
  check(c.widths&&typeof c.widths==='object'&&!Array.isArray(c.widths)&&Object.entries(c.widths).every(([n,w])=>
    typeof n==='string'&&n&&Number.isFinite(w)&&w>=0.05&&w<=10),'网络线宽表无效')
  check(c.currents&&typeof c.currents==='object'&&!Array.isArray(c.currents)&&Object.entries(c.currents).every(([n,i])=>
    typeof n==='string'&&n&&Number.isFinite(i)&&i>=0&&i<=100),'网络电流表无效')
  return c
}

const dirs=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]]
// Binary min-heap with duplicate entries. Pop discards already settled nodes.
class Queue {
  data=[]
  push(id,f){
    const a=this.data
    let k=a.length
    while(k>0){
      const p=(k-1)>>1
      if(a[p].f<=f)break
      a[k]=a[p];k=p
    }
    a[k]={id,f}
  }
  pop(){
    const a=this.data,top=a[0],end=a.pop()
    if(a.length){
      let k=0
      while(2*k+1<a.length){
        let j=2*k+1
        if(j+1<a.length&&a[j+1].f<a[j].f)j++
        if(a[j].f>=end.f)break
        a[k]=a[j];k=j
      }
      a[k]=end
    }
    return top.id
  }
}
export function trialRoute(m,a,priority=[]){
  const {pitch:h,padRadius,viaCost,budget}=config(m.r.routing)
  const [x0,y0,x1,y1]=m.bounds,edge=m.r.edge
  const w=Math.floor((x1-x0)/h)+1,H=Math.floor((y1-y0)/h)+1,N=w*H
  check(N<=600000&&m.parts.reduce((s,p)=>s+p.pads.length,0)<=2500,'试布线规模过大，请增大 routing.pitch 或使用 --placement-only')
  const xy=id=>[round(x0+(id%w)*h),round(y0+Math.floor((id%N)/w)*h)]
  // owner 0 = free, -1 = forbidden. Grid centers enforce one cell of track pitch.
  const owner=new Int32Array(2*N),noVia=new Uint8Array(N),through=new Int32Array(N)
  const occupied=new Set(),nets=new Map(),failed=[],runs=[],vias=[],stats=[]
  const stop=k=>{owner[k]=owner[k+N]=-1}
  for(let j=0;j<H;j++)for(let i=0;i<w;i++){
    const x=x0+i*h,y=y0+j*h
    if(x<x0+edge||x>x1-edge||y<y0+edge||y>y1-edge)stop(i+j*w)
  }
  for(const [l,b,r,t] of m.r.keepouts){
    const lo=Math.max(0,Math.ceil((l-x0)/h-.5)),hi=Math.min(w-1,Math.floor((r-x0)/h+.5))
    for(let j=Math.max(0,Math.ceil((b-y0)/h-.5));j<=Math.min(H-1,Math.floor((t-y0)/h+.5));j++)
      for(let i=lo;i<=hi;i++)stop(i+j*w)
  }
  for(const p of m.parts)for(const [k,q] of p.pads.entries()){
    if(!nets.has(q.net))nets.set(q.net,{name:q.net,id:nets.size+1,pins:[]})
    const net=nets.get(q.net),pn=pinAt(m,a,{i:p.i,k}),cx=Math.round((pn[0]-x0)/h),cy=Math.round((pn[1]-y0)/h)
    const layer=padLayer(p,a[p.i],q)
    check([1,2,12].includes(layer),'暂不支持此焊盘层 '+p.ref)
    const center=cx<0||cy<0||cx>=w||cy>=H?-1:cx+cy*w
    const nodes=layer===12?[center,center+N]:[center+(layer-1)*N]
    if(q.net)net.pins.push({name:p.ref+'.'+q.pin,ref:p.ref,xy:pn,nodes:center<0?[]:nodes})
    if(layer===12&&center>=0)through[center]=net.id
    const d=Math.ceil(padRadius/h)
    for(let v=-d;v<=d;v++)for(let u=-d;u<=d;u++){
      const i=cx+u,j=cy+v
      if(i<0||j<0||i>=w||j>=H||Math.hypot(u,v)*h>padRadius+1e-8)continue
      const pos=i+j*w
      noVia[pos]=1
      for(const z of layer===12?[0,1]:[layer-1]){
        const idx=pos+z*N
        owner[idx]=q.net&&(!owner[idx]||owner[idx]===net.id)?net.id:-1
      }
    }
  }
  const dist=new Float64Array(2*N),parent=new Int32Array(2*N)
  const seen=new Uint32Array(2*N),closed=new Uint32Array(2*N)
  let pass=0,expanded=0
  function path(tree,goal,id){
    const q=new Queue(),gx=goal[0]%w,gy=Math.floor(goal[0]%N/w)
    const open=k=>!owner[k]||owner[k]===id
    pass++
    function visit(k,from,g){
      if(closed[k]===pass||seen[k]===pass&&dist[k]<=g)return
      seen[k]=pass;dist[k]=g;parent[k]=from
      const u=Math.abs(k%w-gx),v=Math.abs(Math.floor(k%N/w)-gy)
      q.push(k,g+Math.max(u,v)+(Math.SQRT2-1)*Math.min(u,v))
    }
    for(const k of tree)visit(k,-1,0)
    while(q.data.length&&expanded<budget){
      const k=q.pop()
      if(closed[k]===pass)continue
      expanded++;closed[k]=pass
      if(goal.includes(k)){
        const nodes=[]
        for(let t=k;t!==-1;t=parent[t])nodes.push(t)
        return nodes.reverse()
      }
      const i=k%w,j=Math.floor(k%N/w),g=dist[k],b=k%N
      for(let n=0;n<8;n++){
        const [u,v]=dirs[n],z=k+u+v*w
        if(i+u<0||i+u>=w||j+v<0||j+v>=H||!open(z))continue
        if(n>=4&&(!open(k+u)||!open(k+v*w)))continue
        visit(z,k,g+(n<4?1:Math.SQRT2))
      }
      const alt=k<N?k+N:b
      if(open(alt)&&(through[b]===id||!noVia[b]))visit(alt,k,g+(through[b]===id?0:viaCost/h))
    }
    return null
  }
  // Grow a connected tree from one pad. Only connected vertices can seed another path.
  // Each remaining pad gets exactly one attempt, even when the budget is exhausted.
  const index=new Map(priority.map((g,j)=>[g.net,j]))
  const rank=n=>index.get(n)??priority.length
  const ordered=[...nets.values()].filter(n=>n.pins.length>1).sort((p,q)=>
    rank(p.name)-rank(q.name)||Number(isGround(p.name))-Number(isGround(q.name))||p.pins.length-q.pins.length||p.id-q.id)
  for(const {name,id,pins} of ordered){
    const critical=priority[index.get(name)]
    const rest=pins.map(p=>({...p,nodes:p.nodes.filter(k=>owner[k]===id),d:Infinity}))
    if(critical)rest.sort((a,b)=>Number(b.name===critical.from)-Number(a.name===critical.from))
    const root=rest.splice(Math.max(0,rest.findIndex(p=>p.nodes.length)),1)[0]
    const tree=new Set(root.nodes),report={name,refs:[...new Set(pins.map(p=>p.ref))],links:rest.length,missed:0,mm:0,vias:0,direct:0}
    const relax=pin=>{
      for(const p of rest){
        const d=Math.hypot(pin.xy[0]-p.xy[0],pin.xy[1]-p.xy[1])
        if(d<p.d){p.d=d;p.from=pin}
      }
    }
    relax(root)
    while(rest.length){
      let at=0
      for(let i=1;i<rest.length;i++)if(rest[i].d<rest[at].d)at=i
      if(critical&&rest.length===pins.length-1){
        const j=rest.findIndex(p=>p.name===critical.to)
        if(j>=0)at=j
      }
      const p=rest.splice(at,1)[0]
      const collision=!tree.size||!p.nodes.length
      const nodes=collision?null:path(tree,p.nodes,id)
      if(!nodes){
        report.missed++
        failed.push({net:name,from:p.from.name,to:p.name,a:p.from.xy,b:p.xy,
          reason:collision?'pad':expanded>=budget?'budget':'blocked'})
        continue
      }
      report.direct+=p.d
      relax(p)
      for(const k of p.nodes)tree.add(k)
      let run=null,prev=0
      for(const [i,k] of nodes.entries()){
        tree.add(k);owner[k]=id;occupied.add(k)
        if(!i)continue
        const start=nodes[i-1],delta=k-start
        if(Math.abs(delta)===N){
          if(through[k%N]!==id){
            vias.push({net:name,at:xy(k)});report.vias++;noVia[k%N]=1
          }
          run=null
        }else{
          report.mm+=h*(start%w!==k%w&&Math.floor(start/w)!==Math.floor(k/w)?Math.SQRT2:1)
          if(!run){run={net:name,layer:k<N?1:2,points:[xy(start)]};runs.push(run)}
          if(prev===delta&&run.points.length>1)run.points.pop()
          run.points.push(xy(k));prev=delta
        }
      }
    }
    report.mm=round(report.mm);report.direct=round(report.direct);stats.push(report)
  }
  // Layer-specific density in ~2 mm tiles. Only actual path cells count.
  const tiles=new Map(),side=Math.max(2,Math.round(2/h))
  for(const k of occupied){
    const i=Math.floor(k%w/side),j=Math.floor((k%N)/w/side),layer=k<N?1:2,key=[i,j,layer].join()
    if(!tiles.has(key))tiles.set(key,{i,j,layer,count:0})
    tiles.get(key).count++
  }
  const hot=[]
  for(const {i,j,layer,count} of tiles.values()){
    const density=count/(side*side)
    if(density<.35)continue
    const l=x0+i*side*h,b=y0+j*side*h
    hot.push({b:[l,b,Math.min(l+side*h,x1),Math.min(b+side*h,y1)].map(round),layer,density:round(density)})
  }
  return {model:'grid-2L',...(priority.length?{priority}:{}),pitch:h,links:stats.reduce((s,n)=>s+n.links,0),missed:failed.length,
    viaCount:vias.length,mm:round(stats.reduce((s,n)=>s+n.mm,0)),hotCount:hot.length,expanded,
    exhausted:failed.some(f=>f.reason==='budget'),stats,runs,vias,failed,hot}
}
