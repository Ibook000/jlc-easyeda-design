import {inside,hit,boxOf,blocks,face,variant,pinAt,audit,round} from './model.js'
import {alignment,delta,deviation} from './floorplan.js'

// Occupied bins are an acceleration structure only. Exact envelope tests still decide every conflict.
export class Index {
  constructor(m,poses){
    this.m=m;this.a=poses;this.cells=new Map();this.boxes=[];this.checks=0
    this.size=Math.max(2,Math.min(10,Math.sqrt(m.parts.reduce((s,p)=>s+p.area,0)/m.parts.length)*1.8))
    poses.forEach((o,i)=>{if(o)this.insert(i)})
  }
  bins(b,extra=0){
    const keys=[]
    for(let x=Math.floor((b[0]-extra)/this.size);x<=Math.floor((b[2]+extra)/this.size);x++)
      for(let y=Math.floor((b[1]-extra)/this.size);y<=Math.floor((b[3]+extra)/this.size);y++)keys.push(x+','+y)
    return keys
  }
  insert(i){
    const b=boxOf(this.m.parts[i],this.a[i]);this.boxes[i]=b
    for(const k of this.bins(b)){
      if(!this.cells.has(k))this.cells.set(k,new Set())
      this.cells.get(k).add(i)
    }
  }
  remove(i){
    for(const k of this.bins(this.boxes[i]))this.cells.get(k).delete(i)
    this.boxes[i]=null
  }
  legal(i,o,b){
    const {bounds,r,parts}=this.m,p=parts[i]
    if(!inside(b,bounds,r.edge)||p.zone&&!inside(b,p.zone)||r.keepouts.some(k=>hit(k,b,r.gap)))return false
    const checked=new Set()
    for(const k of this.bins(b,r.gap))for(const j of this.cells.get(k)||[]){
      if(j===i||checked.has(j))continue
      checked.add(j);this.checks++
      if((r.floorplan.flip===undefined||blocks(p,o,parts[j],this.a[j]))&&hit(this.boxes[j],b,r.gap))return false
    }
    return true
  }
}
const mid=b=>[(b[0]+b[2])/2,(b[1]+b[3])/2]
export function assemble(m,z,signals,base,trial=0,force=-1){
  const {parts,r,bounds}=m,grid=r.grid
  const a=base?base.slice():parts.map(p=>p.fixed?m.initial[p.i]:null)
  const index=new Index(m,a)
  let proposals=0,legal=0
  const terms=parts.map(()=>[])
  function link(u,v,weight,max){
    if(u.i===v.i)return
    terms[u.i].push({u,v,weight,max});terms[v.i].push({u:v,v:u,weight,max})
  }
  for(const q of m.pairs)if(q.kind==='指定'||q.kind==='信号邻近')link(q.a,q.b,q.weight,q.max)
  for(const e of m.edges)if(e.v.length<=12)
    for(let i=1;i<e.v.length;i++)for(let j=0;j<i;j++)link(e.v[i],e.v[j],e.w*2/(e.v.length-1))
  for(const c of signals.caps){link(c.pin,c.positive,6);link(c.g,c.negative,1.8)}
  for(const c of [...signals.clocks,...signals.diffs])for(const t of c.arms){
    link(t.pin,t.pad,4)
    for(const q of t.loads||[])link(q,t.pad,4)
  }
  for(const b of signals.bucks){link(b.s,b.sw,5);link(b.out,b.output.signal,3)}
  const sorted=parts.filter(p=>!p.fixed&&(force===-1||force===p.i)).sort((p,q)=>
    Number(z.groups[z.own[q.i]].hub===q.i)-Number(z.groups[z.own[p.i]].hub===p.i)||
    Number(terms[q.i].some(x=>x.max!=null))-Number(terms[p.i].some(x=>x.max!=null))||
    q.area-p.area||((p.i*17+trial*11)%parts.length)-((q.i*17+trial*11)%parts.length))
  function place(p,first){
    const i=p.i,prev=a[i],g=z.groups[z.own[i]],rect=g.rect
    if(prev)index.remove(i)
    const active=terms[i].filter(q=>a[q.v.i]).map(q=>({...q,point:pinAt(m,a,q.v)})).sort((x,y)=>y.weight-x.weight)
    const root=g.hub!==i?a[g.hub]:null
    const [cx,cy]=mid(rect),target=root?[root.x,root.y]:[cx,cy]
    const seen=new Set()
    let best=Infinity,winner=null
    function consider(x,y,t,layer,raw=false){
      const o={x:raw?x:round(Math.round(x/grid)*grid),y:raw?y:round(Math.round(y/grid)*grid),t,...(layer===p.layer?{}:{layer})}
      const key=[o.x,o.y,t,layer].join()
      if(seen.has(key))return
      seen.add(key);proposals++
      const b=boxOf(p,o)
      if(!index.legal(i,o,b))return
      a[i]=o
      let v=deviation(rect,o.x,o.y)*(trial%3===2?4:1.75)
      v+=Math.hypot(o.x-target[0],o.y-target[1])*(root ? .65 : .32)
      for(const {u,v:other,point,weight,max} of active){
        const xy=pinAt(m,a,u),dist=Math.hypot(xy[0]-point[0],xy[1]-point[1])
        if(max!==undefined&&round(dist)>max+1e-6)return
        v+=weight*dist
        if(p.canFlip&&face(parts[other.i],a[other.i])!==layer&&!parts[other.i].tht)v+=3*weight
      }
      for(const j of z.separate[i])if(index.boxes[j])v+=Math.max(0,z.separation-delta(b,index.boxes[j]))*6
      v+=z.align*(alignment(m,a,z,i)??0)*(1+trial%3)
      if(layer!==p.layer)v+=trial%3===1 ? .2 : 2.5
      if(t)v+=.025
      v+=.006*Math.hypot(o.x-p.x,o.y-p.y)
      legal++
      if(v<best-1e-9){best=v;winner=o}
    }
    if(prev&&force!==i)consider(prev.x,prev.y,prev.t,face(p,prev),true)
    for(const layer of force===i?[3-face(p,prev)]:p.canFlip?[p.layer,3-p.layer]:[p.layer])for(const t of p.turns){
      const shape=variant(p,{t,layer}),[l,b,h,k]=shape.box
      const visit=(x,y)=>consider(x,y,t,layer)
      visit(...target)
      if(p.zone)visit(...mid(p.zone))
      visit(cx,cy)
      if(prev){
        const step=[1,2,4][trial%3]*grid
        for(const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]])visit(prev.x+step*dx,prev.y+step*dy)
        visit(prev.x,prev.y)
      }
      const around=(j,x,y)=>{
        const other=index.boxes[j]
        if(!other)return
        const gap=r.gap
        visit(Math.floor((other[0]-gap-h)/grid)*grid,y)
        visit(Math.ceil((other[2]+gap-l)/grid)*grid,y)
        visit(x,Math.floor((other[1]-gap-k)/grid)*grid)
        visit(x,Math.ceil((other[3]+gap-b)/grid)*grid)
      }
      for(const {u,v,point} of active.slice(0,5)){
        const [dx,dy]=shape.pads[u.k],x=point[0]-dx,y=point[1]-dy
        around(v.i,x,y)
        if(layer!==face(parts[v.i],a[v.i]))visit(x,y)
      }
      const peers=z.peers[i].filter(j=>index.boxes[j]).sort((a1,b1)=>{
        const pos=prev||{x:target[0],y:target[1]}
        return Math.hypot(pos.x-a[a1].x,pos.y-a[a1].y)-Math.hypot(pos.x-a[b1].x,pos.y-a[b1].y)
      })
      for(const j of peers.slice(0,3)){
        around(j,a[j].x,a[j].y)
        if(prev){visit(a[j].x,prev.y);visit(prev.x,a[j].y)}
      }
      if(first){
        const origin=p.zone?mid(p.zone):target
        const step=Math.max(grid,Math.min(h-l,k-b)/2+.25)
        for(let n=1;n<=18;n++){
          const theta=2.399963*n+trial
          const r=step*Math.sqrt(n)*1.6
          visit(origin[0]+r*Math.cos(theta),origin[1]+r*Math.sin(theta))
        }
      }
    }
    if(!winner&&first){
      const [x,y,u,v]=p.zone||bounds
      for(let j=1;j<=1200&&!winner;j++){
        const n=j+trial*127
        for(const layer of p.canFlip?[p.layer,3-p.layer]:[p.layer])
          for(const t of p.turns)consider(x+(u-x)*(n*.61803398875%1),y+(v-y)*(n*.41421356237%1),t,layer)
      }
    }
    a[i]=winner
    if(!winner)return false
    index.insert(i)
    return true
  }
  for(const p of trial%2&&base?[...sorted].reverse():sorted)if(!place(p,!base))return null
  if(!base)for(const p of [...sorted].reverse())if(!place(p,false))return null
  const issues=audit(m,a)
  return issues.length?null:{poses:a,proposals,legal,checks:index.checks}
}
