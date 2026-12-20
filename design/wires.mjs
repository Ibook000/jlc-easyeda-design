// Pure geometry shared by the SVG demo and the native schematic. Coordinates go down on this page.
export function wirePlan(sheet,symbols){
  const routes=[],bodies=[],terminals=[]
  const intersects=(a,b,p=0)=>a[0]<=b[2]+p&&a[2]+p>=b[0]&&a[1]<=b[3]+p&&a[3]+p>=b[1]
  const rect=([x,y],[u,v])=>[Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)]
  const segments=path=>path.slice(1).map((v,i)=>rect(path[i],v))
  const contained=(box,g)=>box[0]>=g.x+5&&box[2]<=g.x+g.w-5&&box[1]>=g.y+33&&box[3]<=g.y+g.h-5
  for(const item of sheet.items){
    const {ref,group}=item,s=symbols.find(s=>s.ref===ref),g=sheet.groups[group],pinMap=sheet.pins[ref]
    if(!s||s.box[0]>=s.box[2]||s.box[1]>=s.box[3]||!s.box.every(Number.isFinite)||!contained(s.box,g)||bodies.some(b=>intersects(b.box,s.box,4)))throw Error(ref+' 包围盒重叠或越过分区，请扩大单元格')
    bodies.push(s)
    if(Object.keys(s.pins).length!==Object.keys(pinMap).length)throw Error(ref+' 引脚数不一致')
    for(const [pin,net] of Object.entries(pinMap)){
      const point=s.pins[pin]
      if(!point||!point.every(Number.isFinite)||!contained([...point,...point],g))throw Error(ref+'.'+pin+' 引脚缺失或越界')
      const [x,y]=point,[l,t,r,b]=s.box
      const sides=[[x-l,-1,0],[r-x,1,0],[y-t,0,-1],[b-y,0,1]]
      const [,dx,dy]=sides.sort((a,b)=>a[0]-b[0])[0]
      const exit=[x+dx*20,y+dy*20]
      const terminal={net,ref,pin,group,point,exit}
      if(terminals.some(p=>p.point[0]===x&&p.point[1]===y))throw Error(ref+' 重叠引脚')
      terminals.push(terminal)
    }
  }
  const signal=terminals.filter(t=>t.net!==null)
  const stub=t=>rect(t.point,t.exit)
  for(const t of signal){
    if(!contained(stub(t),sheet.groups[t.group])||bodies.some(b=>b.ref!==t.ref&&intersects(stub(t),b.box,3))||
      terminals.some(v=>v!==t&&intersects(stub(t),v.net===null?rect(v.point,v.point):stub(v),1)))
      throw Error(t.ref+'.'+t.pin+' 引出空间不足，请调整旋转或布局')
  }
  const distance=(a,b)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])
  const edges=[]
  for(const [i,a] of signal.entries())for(const b of signal.slice(i+1)){
    if(a.net===b.net&&a.group===b.group)edges.push({a,b,d:distance(a.exit,b.exit)})
  }
  // Kruskal with feasible Manhattan paths. A blocked edge becomes two named subnets.
  const parent=new Map(signal.map(t=>[t,t]))
  function root(t){while(t!==parent.get(t))t=parent.get(t);return t}
  const occupied=[],joined=new Set()
  for(const {a,b} of edges.sort((u,v)=>u.d-v.d)){
    if(root(a)===root(b))continue
    const [x,y]=a.exit,[u,v]=b.exit,g=sheet.groups[a.group]
    const mid=(i,j)=>Math.round((i+j)/10)*5
    const shapes=[[[x,v]],[[u,y]]]
    for(const row of [mid(y,v),Math.min(y,v)-15,Math.max(y,v)+15,g.y+45,g.y+g.h-12])shapes.push([[x,row],[u,row]])
    for(const col of [mid(x,u),Math.min(x,u)-15,Math.max(x,u)+15,g.x+12,g.x+g.w-12])shapes.push([[col,y],[col,v]])
    const feasible=[]
    for(const shape of shapes){
      const middle=[a.exit,...shape,b.exit]
      if(segments(middle).some(s=>!contained(s,g)||bodies.some(p=>intersects(s,p.box,3))||
        occupied.some(p=>p.net!==a.net&&intersects(s,p.box,2))||
        terminals.some(t=>t!==a&&t!==b&&intersects(s,t.net===null?rect(t.point,t.point):stub(t),2))))continue
      const path=[]
      let back=false
      for(const p of [a.point,...middle,b.point]){
        const q=path.at(-1),r=path.at(-2)
        if(q&&distance(p,q)===0)continue
        if(r&&((r[0]===q[0]&&p[0]===q[0])||(r[1]===q[1]&&p[1]===q[1]))){
          if(distance(r,p)<distance(r,q)+distance(q,p)-1e-6){back=true;break}
          path.pop()
        }
        path.push(p)
      }
      if(!back)feasible.push({path,cost:path.slice(1).reduce((s,p,k)=>s+distance(p,path[k]),0)+14*path.length})
    }
    if(!feasible.length)continue
    const path=feasible.sort((u,v)=>u.cost-v.cost)[0].path
    routes.push({net:a.net,path,stub:false})
    for(const box of segments(path))occupied.push({net:a.net,box})
    parent.set(root(a),root(b));joined.add(a);joined.add(b)
  }
  for(const t of signal)if(!joined.has(t))routes.push({net:t.net,path:[t.point,t.exit],stub:true})
  return routes
}
