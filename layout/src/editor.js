// This function runs within a live lceda-pro invoke --code-file. Keep it free of imports.
export async function editor(eda, request){
  const need=(ok,msg)=>{ if(!ok)throw new Error(msg) }
  function state(obj,key){
    const getter=obj['getState_'+key]
    return typeof getter==='function'?getter.call(obj):obj[key[0].toLowerCase()+key.slice(1)]
  }
  const num=x=>{need(Number.isFinite(x),'缺少数值几何数据');return Math.round(x*1e6)/1e6}
  const angle=a=>num(((num(a)%360)+360)%360)
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  const C=eda.pcb_PrimitiveComponent
  async function identity(){
    const proj=await eda.dmt_Project.getCurrentProjectInfo()
    const doc=await eda.dmt_SelectControl.getCurrentDocumentInfo()
    need(proj?.uuid&&doc?.uuid&&Array.isArray(proj.data)&&proj.data.some(
      item=>item.pcb?.uuid===doc.uuid || (item.itemType==='PCB'&&item.uuid===doc.uuid)
    ),'请激活目标工程内的 PCB 页签。无法确定工程和文档身份。')
    return {project:proj.uuid,doc:doc.uuid}
  }
  const target=await identity()
  async function guard(){need(same(target,await identity()),'活动 PCB 已切换，操作停止')}
  if(request.action==='drc'){
    const pass=await eda.pcb_Drc.check(true,false,false)
    need(typeof pass==='boolean','未知的 DRC 返回结构')
    const details=pass?null:await eda.pcb_Drc.checkDetailed()
    await guard()
    return {target,pass,details}
  }
  async function bbox(id){
    const b=await eda.pcb_Primitive.getPrimitivesBBox([id])
    need(b,'缺少包围盒 '+id)
    return [b.minX,b.minY,b.maxX,b.maxY].map(num)
  }
  async function all(type){
    const objects=await eda['pcb_Primitive'+type].getAll()
    need(Array.isArray(objects),'无法读取 '+type)
    return objects
  }
  function pose(c){
    return [num(state(c,'X')),num(state(c,'Y')),angle(state(c,'Rotation'))]
  }
  async function read(){
    const parts=[],lines=[],outlines=[],obstacles=[],blockers=[]
    for(const obj of await all('Component')){
      const id=state(obj,'PrimitiveId'),ref=state(obj,'Designator'),locked=state(obj,'PrimitiveLock')
      need(id&&typeof ref==='string'&&ref.trim()&&typeof locked==='boolean','位号、ID 或锁定状态不完整')
      const pins=await C.getAllPinsByPrimitiveId(id)
      need(Array.isArray(pins),'无法读取焊盘 '+ref)
      const pads=pins.map(pin=>{
        const net=state(pin,'Net'),no=state(pin,'PadNumber')
        need(no!=null && (net==null||typeof net==='string'),'焊盘编号或网络异常 '+ref)
        return {pin:String(no),net:net??'',x:num(state(pin,'X')),y:num(state(pin,'Y')),layer:num(state(pin,'Layer'))}
      }).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
      const [x,y,rotation]=pose(obj)
      parts.push({id,ref,x,y,rotation,locked,layer:num(state(obj,'Layer')),bbox:await bbox(id),pads})
    }
    for(const type of ['Line','Polyline','Arc','Via','Pour','Fill','Region','Pad']){
      for(const obj of await all(type)){
        const id=state(obj,'PrimitiveId')
        need(id,'未知图元 ID')
        if(type==='Via'||type==='Pour'){blockers.push(type+'/'+id);continue}
        const layer=num(state(obj,'Layer'))
        if(layer===11 && type==='Polyline'){
          const polygon=state(obj,'Polygon')
          const source=polygon?.getSource?.()??polygon
          need(Array.isArray(source),'不可识别的板框')
          outlines.push(source)
        }else if(layer===11&&type==='Line'){
          lines.push(['StartX','StartY','EndX','EndY'].map(k=>num(state(obj,k))))
        }else if(type==='Region'||type==='Pad'||(type==='Fill'&&layer===12)){
          obstacles.push(await bbox(id))
        }else if(layer===1||layer===2||layer===11||layer===12||layer>=15&&layer<=46){
          blockers.push(type+'/'+id)
        }
      }
    }
    await guard()
    return {target,parts:parts.sort((a,b)=>a.ref.localeCompare(b.ref)),lines:lines.sort(),outlines:outlines.sort(),
      obstacles:obstacles.sort(),blockers:blockers.sort()}
  }
  const initial=await read()
  if(request.action==='capture')return initial
  if(request.action==='route'){
    const close=(a,b)=>Math.abs(a-b)<0.001
    need(same(initial,request.snapshot),'工程已变化，需重新采集后再布线')
    need(!initial.blockers.length,'板上已有铜或不支持的图元，仅支持未布线板自己布线')
    const L=eda.pcb_PrimitiveLine,V=eda.pcb_PrimitiveVia
    need(typeof L.create==='function'&&typeof V.create==='function'&&typeof L.delete==='function'&&typeof V.delete==='function',
      '本机缺少铜线或过孔的创建/删除接口，未写入任何铜')
    const idOf=r=>typeof r==='string'||typeof r==='number'?r:r?.primitiveId??r?.PrimitiveId??r?.id
    const created=[]
    try{
      for(const op of request.operations){
        await guard()
        let r
        if(op.kind==='track'){
          r=await L.create(op.x1,op.y1,op.x2,op.y2,op.width,op.layer,op.net)
        }else if(op.kind==='via'){
          r=await V.create(op.x,op.y,op.diameter,op.drill,1,2,op.net)
        }else need(false,'未知布线操作')
        const id=idOf(r)
        need(id!=null,'创建铜线或过孔未返回图元 ID')
        created.push({kind:op.kind,id,op})
      }
      await guard()
      const after=await read()
      need(same({...after,blockers:[]},{...initial,blockers:[]}),'写入期间板框、器件或焊盘发生变化')
      const lines=new Map((await all('Line')).map(o=>[state(o,'PrimitiveId'),o]))
      const vias=new Map((await all('Via')).map(o=>[state(o,'PrimitiveId'),o]))
      for(const {kind,id,op} of created){
        if(kind==='track'){
          const o=lines.get(id)
          need(o,'回读缺少铜线 '+id)
          const x1=num(state(o,'StartX')),y1=num(state(o,'StartY')),x2=num(state(o,'EndX')),y2=num(state(o,'EndY'))
          need(close(x1,op.x1)&&close(y1,op.y1)&&close(x2,op.x2)&&close(y2,op.y2),'铜线端点回读不符 '+id)
          need(num(state(o,'Layer'))===op.layer&&(state(o,'Net')??'')===op.net,'铜线层或网络回读不符 '+id)
          const w=state(o,'Width')
          need(typeof w!=='number'||close(num(w),op.width),'铜线宽度回读不符 '+id)
        }else{
          const o=vias.get(id)
          need(o,'回读缺少过孔 '+id)
          need(close(num(state(o,'X')),op.x)&&close(num(state(o,'Y')),op.y),'过孔坐标回读不符 '+id)
          need((state(o,'Net')??'')===op.net,'过孔网络回读不符 '+id)
        }
      }
      const pass=await eda.pcb_Drc.check(true,false,false)
      need(typeof pass==='boolean','未知的 DRC 返回结构')
      const drc={pass,details:pass?null:await eda.pcb_Drc.checkDetailed()}
      await guard()
      return {applied:true,target,written:{tracks:created.filter(c=>c.kind==='track').length,vias:created.filter(c=>c.kind==='via').length},after,drc}
    }catch(error){
      const unresolved=[]
      for(const c of created.slice().reverse()){
        try{await guard();await (c.kind==='track'?L:V).delete(c.id)}catch{unresolved.push(c.id)}
      }
      let restored=false
      try{restored=same(await read(),initial)}catch{}
      return {applied:false,error:String(error&&error.message||error),restored,unresolved,target}
    }
  }
  need(request.action==='apply'&&same(initial,request.snapshot),'工程已变化，需重做布局')
  need(!initial.blockers.length,'此版仅写回未布线的 PCB')
  const byId=new Map(initial.parts.map(p=>[p.id,p]))
  const touched=[]
  const close=(a,b)=>Math.abs(a-b)<0.001
  function at(o,p){return o.every((v,i)=>close(v,p[i]))}
  const livePose=obj=>[...pose(obj),num(state(obj,'Layer'))]
  async function set(c,from,to){
    await guard()
    const obj=await C.get(c.id)
    need(obj&&state(obj,'Designator')===c.ref&&state(obj,'PrimitiveLock')===false&&at(livePose(obj),from),'位姿或锁定状态改变 '+c.ref)
    const result=await C.modify(c.id,{x:to[0],y:to[1],rotation:to[2],...(from[3]!==to[3]?{layer:to[3]}:{})})
    need(result!==false&&at(livePose(await C.get(c.id)),to),'移动回读失败 '+c.ref)
  }
  try{
    for(const m of request.operations){
      const c=byId.get(m.id)
      need(c&&!c.locked&&c.ref===m.ref&&[1,2].includes(c.layer)&&[1,2].includes(m.layer),'无效的移动目标')
      if(c.layer!==m.layer)need(c.pads.length&&c.pads.every(p=>p.layer===c.layer),'不允许翻转混合层器件')
      const old=[c.x,c.y,c.rotation,c.layer],to=[...m.to,m.layer]
      touched.push({c,old,to})
      await set(c,old,to)
    }
    const after=await read()
    need(same({...after,parts:[]},{...initial,parts:[]})&&after.parts.length===initial.parts.length,'板框或障碍发生变化')
    for(const p of after.parts){
      const op=request.operations.find(x=>x.id===p.id),c=byId.get(p.id)
      if(!op){need(same(c,p),'固定或未选器件发生变化 '+p.ref);continue}
      need(c.ref===p.ref&&p.layer===op.layer&&p.locked===c.locked&&at([p.x,p.y,p.rotation],op.to),'回读与预期不一致 '+p.ref)
      const mirror=c.layer!==p.layer?-1:1,a=(p.rotation-mirror*c.rotation)*Math.PI/180
      const rot=(x,y)=>[p.x+mirror*(x-c.x)*Math.cos(a)-(y-c.y)*Math.sin(a),p.y+mirror*(x-c.x)*Math.sin(a)+(y-c.y)*Math.cos(a)]
      const pins=p.pads.slice()
      for(const q of c.pads){
        const xy=rot(q.x,q.y)
        const k=pins.findIndex(t=>q.pin===t.pin&&q.net===t.net&&(mirror<0?p.layer:q.layer)===t.layer&&at(xy,[t.x,t.y]))
        need(k!==-1,'焊盘坐标或网络不符 '+p.ref);pins.splice(k,1)
      }
      need(!pins.length,'多出焊盘 '+p.ref)
      const v=rot(c.bbox[0],c.bbox[1]),w=rot(c.bbox[2],c.bbox[3])
      need(at([Math.min(v[0],w[0]),Math.min(v[1],w[1]),Math.max(v[0],w[0]),Math.max(v[1],w[1])],p.bbox),'包围盒变化 '+p.ref)
    }
    return {applied:true,changed:touched.length,target,after}
  }catch(error){
    const unresolved=[]
    for(const {c,old,to} of touched.reverse()){
      try{
        await guard()
        if(!at(livePose(await C.get(c.id)),old))await set(c,to,old)
      }catch{unresolved.push(c.ref)}
    }
    let restored=false
    try{restored=same(await read(),initial)}catch{}
    return {applied:false,error:String(error),restored,unresolved,target}
  }
}
