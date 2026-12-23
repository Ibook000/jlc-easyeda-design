// Own physical router (v1). Two copper layers, real track width / clearance / via geometry.
// Produces copper primitives ready to be written back through the official CLI.
import {check,round,isGround,pinAt,padLayer,model} from './model.js'
import {config} from './router.js'

const dirs=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]]
class Queue{
  data=[]
  push(id,f){const a=this.data;let k=a.length;while(k>0){const p=(k-1)>>1;if(a[p].f<=f)break;a[k]=a[p];k=p}a[k]={id,f}}
  pop(){const a=this.data,top=a[0],end=a.pop();if(a.length){let k=0;while(2*k+1<a.length){let j=2*k+1;if(j+1<a.length&&a[j+1].f<a[j].f)j++;if(a[j].f>=end.f)break;a[k]=a[j];k=j}a[k]=end}return top.id}
}
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])

// Point to segment distance.
function pointSeg(p,a,b){
  const u=b[0]-a[0],v=b[1]-a[1],d=u*u+v*v
  const t=d?Math.max(0,Math.min(1,((p[0]-a[0])*u+(p[1]-a[1])*v)/d)):0
  return Math.hypot(p[0]-a[0]-t*u,p[1]-a[1]-t*v)
}
function segSeg(a,b,c,d){
  const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])
  const d1=cross(c,d,a),d2=cross(c,d,b),d3=cross(a,b,c),d4=cross(a,b,d)
  if(((d1>0&&d2<0)||(d1<0&&d2>0))&&((d3>0&&d4<0)||(d3<0&&d4>0)))return 0
  return Math.min(pointSeg(a,c,d),pointSeg(b,c,d),pointSeg(c,a,b),pointSeg(d,a,b))
}

const padLayers=(p,pose,q)=>{const L=padLayer(p,pose,q);return L===12?[1,2]:[L]}
// Independent geometry review of the produced copper (also used by tests).
export function clearanceAudit(m,poses,plan,cfgArg){
  const cfg=config(cfgArg??m.r.routing),padR=cfg.padRadius,clr=cfg.clearance,edge=m.r.edge,issues=[]
  const fs=[];let id=0
  for(const p of m.parts)for(const [k,q] of p.pads.entries()){
    const xy=pinAt(m,poses,{i:p.i,k})
    fs.push({kind:'disk',pad:true,layers:padLayers(p,poses[p.i],q),net:q.net||'~'+(id++),x:xy[0],y:xy[1],r:padR,ref:p.ref+'.'+q.pin})
  }
  for(const t of plan.tracks||[])if(!t.stub){
    const r=t.width/2
    for(let i=1;i<t.points.length;i++){
      const a=t.points[i-1],b=t.points[i]
      if(dist(a,b)<1e-9)continue
      fs.push({kind:'seg',layers:t.layer===12?[1,2]:[t.layer],net:t.net||'~'+(id++),a,b,r,ref:'走线 '+t.net})
    }
    for(const [x,y] of t.points)if(x<m.bounds[0]+edge+r-1e-6||x>m.bounds[2]-edge-r+1e-6||y<m.bounds[1]+edge+r-1e-6||y>m.bounds[3]-edge-r+1e-6)
      issues.push({ref:'板边',detail:'走线距板边不足 '+t.net})
  }
  for(const v of plan.vias||[])fs.push({kind:'disk',layers:[1,2],net:v.net||'~'+(id++),x:v.x,y:v.y,r:v.diameter/2,ref:'过孔 '+v.net})
  for(let i=0;i<fs.length;i++)for(let j=i+1;j<fs.length;j++){
    const a=fs[i],b=fs[j]
    if(a.net===b.net||a.pad&&b.pad||!a.layers.some(L=>b.layers.includes(L)))continue
    let gap
    if(a.kind==='disk'&&b.kind==='disk')gap=Math.hypot(a.x-b.x,a.y-b.y)-a.r-b.r
    else if(a.kind==='seg'&&b.kind==='disk')gap=pointSeg([b.x,b.y],a.a,a.b)-a.r-b.r
    else if(a.kind==='disk'&&b.kind==='seg')gap=pointSeg([a.x,a.y],b.a,b.b)-a.r-b.r
    else gap=segSeg(a.a,a.b,b.a,b.b)-a.r-b.r
    if(gap<clr-1e-5)issues.push({ref:'间距',detail:a.ref+' ↔ '+b.ref+' 净距 '+round(gap)+' mm < '+clr+' mm'})
  }
  return issues
}

export function routeBoard(input,poses=null,opt={}){
  const m=input.r?input:model(input,opt.rules??{})
  const a=poses??m.initial
  const cfg=config(m.r.routing)
  const {pitch:h,padRadius,clearance:clr,viaDiameter,viaDrill,viaCost,bendCost,budget,edge}=Object.assign({},cfg,{edge:m.r.edge})
  const wOf=name=>cfg.widths[name]??cfg.trackWidth
  const wMax=Math.max(cfg.trackWidth,...Object.values(cfg.widths))
  const [x0,y0,x1,y1]=m.bounds
  const w=Math.floor((x1-x0)/h)+1,H=Math.floor((y1-y0)/h)+1,N=w*H
  check(N<=600000&&m.parts.reduce((s,p)=>s+p.pads.length,0)<=2500,'自研布线规模过大，请增大 routing.pitch 或减少器件')
  const claim=new Int32Array(2*N) // 0 free, -1 blocked, netId otherwise
  const noVia=new Uint8Array(N),through=new Int32Array(N)
  const xy=k=>[round(x0+(k%w)*h),round(y0+Math.floor(k%N/w)*h)]
  const layerIdx=(L)=>L===12?[0,1]:[L-1]
  function stamp(cx,cy,L,id,radius){
    const d=Math.ceil(radius/h)
    for(let v=-d;v<=d;v++)for(let u=-d;u<=d;u++){
      if(Math.hypot(u,v)*h>=radius-1e-9)continue
      const i=cx+u,j=cy+v
      if(i<0||j<0||i>=w||j>=H)continue
      for(const z of layerIdx(L)){
        const idx=i+j*w+z*N
        if(id<0){if(claim[idx]===0||claim[idx]===id)claim[idx]=-1}
        else if(claim[idx]===0||claim[idx]===id)claim[idx]=id
      }
    }
  }
  function stampAt(px,py,L,id,radius){
    const i0=Math.max(0,Math.ceil((px-x0-radius)/h)),i1=Math.min(w-1,Math.floor((px-x0+radius)/h))
    const j0=Math.max(0,Math.ceil((py-y0-radius)/h)),j1=Math.min(H-1,Math.floor((py-y0+radius)/h))
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      if(Math.hypot(x0+i*h-px,y0+j*h-py)>=radius-1e-9)continue
      for(const z of layerIdx(L)){
        const idx=i+j*w+z*N
        if(id<0)claim[idx]=-1
        else if(claim[idx]===0)claim[idx]=id
        else if(claim[idx]!==id)claim[idx]=-1 // clearance zones of two nets overlap: nobody may pass
      }
    }
  }
  function stampNoViaAt(px,py,radius){
    const i0=Math.max(0,Math.ceil((px-x0-radius)/h)),i1=Math.min(w-1,Math.floor((px-x0+radius)/h))
    const j0=Math.max(0,Math.ceil((py-y0-radius)/h)),j1=Math.min(H-1,Math.floor((py-y0+radius)/h))
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++)
      if(Math.hypot(x0+i*h-px,y0+j*h-py)<radius-1e-9)noVia[i+j*w]=1
  }
  function stampNoVia(cx,cy,radius){
    const d=Math.ceil(radius/h)
    for(let v=-d;v<=d;v++)for(let u=-d;u<=d;u++){
      if(Math.hypot(u,v)*h>=radius-1e-9)continue
      const i=cx+u,j=cy+v
      if(i>=0&&j>=0&&i<w&&j<H)noVia[i+j*w]=1
    }
  }
  // Board edge and keep-outs: keep copper body (not just centerline) inside.
  const margin=edge+wMax/2
  for(let j=0;j<H;j++)for(let i=0;i<w;i++){
    const x=x0+i*h,y=y0+j*h
    if(x<x0+margin-1e-9||x>x1-margin+1e-9||y<y0+margin-1e-9||y>y1-margin+1e-9){claim[i+j*w]=-1;claim[i+j*w+N]=-1}
  }
  for(const [l,b,r,t] of m.r.keepouts){
    const e=wMax/2
    for(let j=0;j<H;j++)for(let i=0;i<w;i++){
      const x=x0+i*h,y=y0+j*h
      if(x>l-e&&x<r+e&&y>b-e&&y<t+e){claim[i+j*w]=-1;claim[i+j*w+N]=-1}
    }
  }
  const netMap=new Map(),nets=[]
  const netId=name=>{if(!netMap.has(name)){netMap.set(name,nets.length+1);nets.push({name,id:nets.length+1,pins:[]})}return netMap.get(name)}
  for(const p of m.parts)for(const [k,q] of p.pads.entries()){
    const pn=pinAt(m,a,{i:p.i,k}),cx=Math.round((pn[0]-x0)/h),cy=Math.round((pn[1]-y0)/h)
    const L=padLayer(p,a[p.i],q)
    check([1,2,12].includes(L),'暂不支持此焊盘层 '+p.ref)
    const inside=cx>=0&&cy>=0&&cx<w&&cy<H,center=inside?cx+cy*w:-1
    const id=q.net?netId(q.net):-1
    if(q.net&&inside)for(const z of layerIdx(L))nets[id-1].pins.push({name:p.ref+'.'+q.pin,ref:p.ref,xy:pn,nodes:[center+z*N]})
    if(L===12&&inside&&q.net)through[center]=netMap.get(q.net)
    if(inside){
      stampAt(pn[0],pn[1],L,id??-1,padRadius+clr+wMax/2+h/2)
      stampNoViaAt(pn[0],pn[1],padRadius+viaDiameter/2+clr+h/2)
    }
  }
  // Routing priority: critical nets first, ground last, small nets before large ones.
  const priority=opt.priority||[]
  const index=new Map(priority.map((g,j)=>[g.net,j]))
  const rank=n=>index.get(n)??priority.length
  const ordered=nets.filter(n=>n.pins.length>1).sort((p,q)=>
    rank(p.name)-rank(q.name)||Number(isGround(p.name))-Number(isGround(q.name))||p.pins.length-q.pins.length||p.id-q.id)
  // Direction-aware A* (inspired by Freerouting / KiCadRoutingTools):
  // search state = copper cell + incoming direction. Changing direction pays a
  // bend penalty, so a straight run or a single 45°/90° corner beats a staircase.
  const N2=2*N,S=9*N2,distArr=new Float64Array(S),parent=new Int32Array(S),seen=new Uint8Array(S),closed=new Uint8Array(S)
  const turnCost=(a,b)=>{if(a===8||a===b)return 0;return bendCost+0.5*(Math.min(Math.abs(a-b),8-Math.abs(a-b))-1)}
  const dirIndex=(dx,dy)=>{for(let n=0;n<8;n++)if(dirs[n][0]===dx&&dirs[n][1]===dy)return n;return 8}
  let pass=0,expanded=0,hitBudget=false
  function pathSearch(tree,goal,id){
    const q=new Queue(),gx=goal[0]%w,gy=Math.floor(goal[0]%N/w),goalSet=new Set(goal)
    const open=k=>claim[k]===0||claim[k]===id
    pass++;if(pass>255){seen.fill(0);closed.fill(0);pass=1}
    function visit(k,dir,from,g){
      const s=dir*N2+k
      if(closed[s]===pass||seen[s]===pass&&distArr[s]<=g)return
      seen[s]=pass;distArr[s]=g;parent[s]=from
      const u=Math.abs(k%w-gx),v=Math.abs(Math.floor(k%N/w)-gy)
      q.push(s,g+Math.max(u,v)+(Math.SQRT2-1)*Math.min(u,v))
    }
    for(const [k,d] of tree)visit(k,d,-1,0)
    while(q.data.length){
      if(expanded>=budget){hitBudget=true;return null}
      const s=q.pop()
      if(closed[s]===pass)continue
      expanded++;closed[s]=pass
      const dir=Math.floor(s/N2),k=s%N2
      if(goalSet.has(k)){
        const nodes=[]
        for(let t=s;t!==-1;t=parent[t])nodes.push(t%N2)
        return nodes.reverse()
      }
      const i=k%w,j=Math.floor(k%N/w),g=distArr[s],b=k%N
      for(let n=0;n<8;n++){
        const [u,v]=dirs[n],z=k+u+v*w
        if(i+u<0||i+u>=w||j+v<0||j+v>=H||!open(z))continue
        if(n>=4&&(!open(k+u)||!open(k+v*w)))continue
        visit(z,n,s,g+(n<4?1:Math.SQRT2)+turnCost(dir,n))
      }
      const alt=k<N?k+N:k-N
      if(open(alt)&&(through[b]===id||!noVia[b]))visit(alt,dir,s,g+(through[b]===id?0:viaCost/h))
    }
    return null
  }
  // Fallback: plain cell A* (no direction state). Dense boards exhaust the
  // 9-direction state budget quickly; switching to the old cell search keeps
  // connectivity there while easy boards still get bend-minimised routes.
  let plain=null,turnOff=false
  function plainSearch(tree,goal,id){
    if(!plain){
      const M=2*N
      plain={dist:new Float64Array(M),parent:new Int32Array(M),seen:new Uint8Array(M),closed:new Uint8Array(M),pass:0}
    }
    const {dist:pd,parent:pp,seen:ps,closed:pc}=plain
    const q=new Queue(),gx=goal[0]%w,gy=Math.floor(goal[0]%N/w),goalSet=new Set(goal)
    const open=k=>claim[k]===0||claim[k]===id
    plain.pass++;if(plain.pass>255){ps.fill(0);pc.fill(0);plain.pass=1}
    const pass=plain.pass
    function visit(k,from,g){
      if(pc[k]===pass||ps[k]===pass&&pd[k]<=g)return
      ps[k]=pass;pd[k]=g;pp[k]=from
      const u=Math.abs(k%w-gx),v=Math.abs(Math.floor(k%N/w)-gy)
      q.push(k,g+Math.max(u,v)+(Math.SQRT2-1)*Math.min(u,v))
    }
    for(const k of tree.keys())visit(k,-1,0)
    while(q.data.length){
      if(expanded>=budget*4){hitBudget=true;return null}
      const k=q.pop()
      if(pc[k]===pass)continue
      expanded++;pc[k]=pass
      if(goalSet.has(k)){
        const nodes=[]
        for(let t=k;t!==-1;t=pp[t])nodes.push(t)
        return nodes.reverse()
      }
      const i=k%w,j=Math.floor(k%N/w),g=pd[k],b=k%N
      for(let n=0;n<8;n++){
        const [u,v]=dirs[n],z=k+u+v*w
        if(i+u<0||i+u>=w||j+v<0||j+v>=H||!open(z))continue
        if(n>=4&&(!open(k+u)||!open(k+v*w)))continue
        visit(z,k,g+(n<4?1:Math.SQRT2))
      }
      const alt=k<N?k+N:k-N
      if(open(alt)&&(through[b]===id||!noVia[b]))visit(alt,k,g+(through[b]===id?0:viaCost/h))
    }
    return null
  }
  const runs=[],vias=[],failed=[],stats=[]
  for(const {name,id,pins} of ordered){
    const width=wOf(name),zz=Math.max(width/2+clr+wMax/2,width/2+clr+viaDiameter/2)
    const critical=priority[index.get(name)]
    const rest=pins.map(p=>({...p,nodes:p.nodes.filter(k=>k>=0&&(claim[k]===0||claim[k]===id)),d:Infinity})).filter(p=>p.nodes.length)
    if(rest.length<pins.length)failed.push({net:name,from:name,to:name,a:pins[0].xy,b:pins[0].xy,reason:'pad'})
    if(!rest.length)continue
    const root=rest.splice(Math.max(0,rest.findIndex(p=>p.nodes.length)),1)[0]
    const tree=new Map(root.nodes.map(k=>[k,8]))
    const report={name,width,refs:[...new Set(pins.map(p=>p.ref))],links:rest.length,missed:0,mm:0,vias:0,direct:0}
    const relax=pin=>{for(const p of rest){const d=dist(pin.xy,p.xy);if(d<p.d){p.d=d;p.from=pin}}}
    relax(root)
    while(rest.length){
      let at=0
      for(let i=1;i<rest.length;i++)if(rest[i].d<rest[at].d)at=i
      if(critical&&rest.length===pins.length-1){const j=rest.findIndex(p=>p.name===critical.to);if(j>=0)at=j}
      const p=rest.splice(at,1)[0]
      const collision=!tree.size||!p.nodes.length
      let nodes=collision?null:null,directBudget=false
      if(!collision&&!turnOff){
        const before=hitBudget
        nodes=pathSearch(tree,p.nodes,id)
        if(!nodes&&hitBudget&&!before){turnOff=true;hitBudget=false}
      }
      if(!collision&&!nodes){nodes=plainSearch(tree,p.nodes,id);directBudget=true}
      if(!nodes){
        report.missed++;failed.push({net:name,from:p.from.name,to:p.name,a:p.from.xy,b:p.xy,
          reason:collision?'pad':hitBudget?'budget':'blocked'})
        continue
      }
      report.direct+=p.d;relax(p)
      for(const k of p.nodes)if(!tree.has(k))tree.set(k,8)
      const goalXY=p.xy,goalLayer=p.nodes[0]<N?1:2
      let run=null,prev=0
      for(const [i,k] of nodes.entries()){
        claim[k]=id
        stamp(Math.round((xy(k)[0]-x0)/h),Math.round((xy(k)[1]-y0)/h),k<N?1:2,id,zz)
        if(!i){if(!tree.has(k))tree.set(k,8);continue}
        const start=nodes[i-1],delta=k-start
        tree.set(k,Math.abs(delta)===N?8:dirIndex((k%w)-(start%w),Math.floor(k%N/w)-Math.floor(start%N/w)))
        if(Math.abs(delta)===N){
          if(through[k%N]!==id){
            const at=xy(k)
            vias.push({net:name,x:at[0],y:at[1],diameter:viaDiameter,drill:viaDrill,layers:[1,2]})
            report.vias++
            const cx=Math.round((at[0]-x0)/h),cy=Math.round((at[1]-y0)/h)
            stampNoVia(cx,cy,viaDiameter+clr)
            stamp(cx,cy,12,id,Math.max(viaDiameter+clr,viaDiameter/2+clr+wMax/2))
          }
          run=null
        }else{
          report.mm+=h*(start%w!==k%w&&Math.floor(start/w)!==Math.floor(k/w)?Math.SQRT2:1)
          if(!run){run={net:name,layer:k<N?1:2,width,points:[xy(start)]};runs.push(run)}
          if(prev===delta&&run.points.length>1)run.points.pop()
          run.points.push(xy(k));prev=delta
        }
      }
      // Stub from the last grid cell to the exact destination pad center.
      const last=xy(nodes[nodes.length-1])
      if(dist(last,goalXY)>1e-6){
        const layer=goalLayer
        const stub={net:name,layer,width,points:[last,goalXY],stub:true}
        runs.push(stub)
      }
    }
    report.mm=round(report.mm);report.direct=round(report.direct);stats.push(report)
  }
  const tracks=runs.filter(r=>r.points.length>1&&r.points.some((q,i)=>i&&dist(q,r.points[i-1])>1e-9))
    .map(r=>{const o={net:r.net,layer:r.layer,width:r.width,points:r.points.map(([x,y])=>[round(x),round(y)])};if(r.stub)o.stub=true;return o})
  const plan={model:'own-2L',pitch:h,padRadius,clearance:clr,trackWidth:cfg.trackWidth,viaDiameter,viaDrill,
    widths:{...cfg.widths},links:stats.reduce((s,n)=>s+n.links,0),missed:failed.length,viaCount:vias.length,
    mm:round(stats.reduce((s,n)=>s+n.mm,0)),exhausted:failed.some(f=>f.reason==='budget'),expanded,
    stats,tracks,vias,failed}
  // Geometry self-check; a violated plan must never be written to the PCB.
  plan.issues=clearanceAudit(m,a,plan,cfg)
  return plan
}
