import {editor} from '../layout/src/editor.js'
import {comparePins,readEnet,matchCatalog} from './selection.mjs'
import {wirePlan} from './wires.mjs'

// Serialized into the official --code-file sandbox. Only the fixed helpers below are injected.
export async function runDesign(eda,req,helpers){
  const {comparePins,readEnet,matchCatalog,wirePlan,editor}=helpers
  const {action,plan}=req
  const need=(ok,msg)=>{if(!ok)throw Error(msg)}
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  const prop=(o,k)=>typeof o?.['getState_'+k]==='function'?o['getState_'+k]():o?.[k[0].toLowerCase()+k.slice(1)]
  const lib=eda.lib_Device
  const pair=v=>({uuid:v?.uuid,libraryUuid:v?.libraryUuid})
  async function lookup(item){
    need(item?.uuid&&item.libraryUuid,'缺少器件库 UUID')
    const d=await lib.get(item.uuid,item.libraryUuid)
    need(d&&same(pair(item),pair(d)),'库器件不存在或返回了其他器件')
    const f=d.association?.footprint,s=d.association?.symbol
    const fp=f?.uuid&&f.libraryUuid?await eda.lib_Footprint.get(f.uuid,f.libraryUuid):null
    const p=d.property??{}
    return {...pair(d),name:d.name,mpn:p.manufacturerId,manufacturer:p.manufacturer,lcsc:p.supplierId,
      package:fp&&same(pair(fp),pair(f))?fp.name:undefined,
      symbol:pair(s),footprint:pair(f),multi:!!d.subPartNames?.length}
  }
  if(action==='search'){
    const hits=await lib.search(req.key,undefined,undefined,undefined,req.count,1)
    need(Array.isArray(hits),'器件库结果结构未知')
    const results=[]
    for(const hit of hits.slice(0,req.count)){
      try{results.push(await lookup(hit))}catch(e){results.push({...pair(hit),error:String(e)})}
    }
    return {results}
  }
  const identity=async()=>{
    const project=await eda.dmt_Project.getCurrentProjectInfo(),doc=await eda.dmt_SelectControl.getCurrentDocumentInfo()
    const boards=project?.data?.filter(b=>b.schematic?.uuid&&b.pcb?.uuid&&
      (b.pcb.uuid===doc?.uuid||b.schematic.page?.some(p=>p.uuid===doc?.uuid)))
    need(project?.uuid&&doc?.uuid&&boards?.length===1,'活动页已切换或无法识别，请打开同一板子下已关联的原理图或 PCB')
    const b=boards[0]
    need(b.schematic.page?.length===1&&b.schematic.page[0].uuid,'自动绘制仅支持单页原理图')
    return {target:{project:project.uuid,schematic:b.schematic.uuid,page:b.schematic.page[0].uuid,pcb:b.pcb.uuid},active:doc.uuid}
  }
  const {target,active}=await identity()
  const guard=async kind=>{
    const current=await identity()
    need(same(current.target,target)&&current.active===target[kind],'文档、页签或板子已切换，停止')
  }
  if(action!=='review')need(same(target,plan.target),'目标工程或板子与选型时不同')
  need(active===target[action==='handoff'?'pcb':'page'],'请激活正确页签')
  const parts=action==='review'?req.bom.parts:plan.bom.parts
  if(action!=='handoff'){
    const catalog=[]
    for(const p of parts)if(!catalog.some(d=>same(pair(d),pair(p))))catalog.push(await lookup(p))
    const bindings=matchCatalog(parts,catalog)
    await guard('page')
    if(action==='review')return {target,bindings}
    need(same(bindings,plan.bindings),'库关联已变化，请重新选型')
  }
  const {sheet,bindings}=plan
  const C=eda.sch_PrimitiveComponent,W=eda.sch_PrimitiveWire,S=eda.sch_Document
  async function settle(){
    const r=await S.waitForAllDocsConsistent({timeoutMs:30000})
    need(r?.ok===true,'原理图数据未稳定，不继续写入或转板')
    await guard('page')
  }
  const at=([x,y])=>[sheet.origin[0]+x,sheet.origin[1]-y]
  const reverse=(x,y)=>[x-sheet.origin[0],sheet.origin[1]-y]
  async function draw(){
    await settle()
    for(const k of ['Component','Wire','Text','Rectangle']){
      const all=await eda['sch_Primitive'+k].getAll()
      need(Array.isArray(all)&&!all.length,'请使用空白原理图副本，发现已有 '+k)
    }
    const ids=new Map(),symbols=[]
    for(const pos of sheet.items){
      const b=bindings.find(p=>p.ref===pos.ref)
      await guard('page')
      const comp=await C.create(pair(b),...at([pos.x,pos.y]),undefined,pos.rotation,false,true,true)
      const id=prop(comp,'PrimitiveId')
      need(id,'创建设计器件失败 '+pos.ref)
      await guard('page')
      const updated=await C.modify(id,{designator:pos.ref})
      need(updated&&prop(updated,'Designator')===pos.ref,'位号写回失败 '+pos.ref)
      ids.set(pos.ref,id)
    }
    await settle()
    for(const [ref,id] of ids){
      const live=await C.getAllPinsByPrimitiveId(id)
      need(Array.isArray(live)&&live.length===Object.keys(sheet.pins[ref]).length,'引脚数量不符 '+ref)
      const pins=Object.create(null)
      for(const p of live){
        const n=String(prop(p,'PinNumber'))
        need(!Object.hasOwn(pins,n)&&Object.hasOwn(sheet.pins[ref],n),'引脚编号不符 '+ref+'.'+n)
        pins[n]=reverse(prop(p,'X'),prop(p,'Y'))
        if(sheet.pins[ref][n]===null){
          await guard('page')
          need(typeof p.setState_NoConnected==='function'&&typeof p.done==='function','本机不支持 NC 标注，请人工复核')
          p.setState_NoConnected(true)
          need(await p.done()!==false,'无法设置 NC')
        }
      }
      const box=await eda.sch_Primitive.getPrimitivesBBox([id])
      need(box,'无法取得符号边界 '+ref)
      symbols.push({ref,pins,box:[...reverse(box.minX,box.maxY),...reverse(box.maxX,box.minY)]})
    }
    const wires=wirePlan(sheet,symbols)
    for(const [i,g] of sheet.groups.entries()){
      await guard('page')
      need(await eda.sch_PrimitiveRectangle.create(...at([g.x,g.y]),g.w,g.h,0,0,'#8CA7AE',null,1),'绘制分区失败')
      await guard('page')
      need(await eda.sch_PrimitiveText.create(...at([g.x+12,g.y+20]),String(i+1).padStart(2,'0')+'   '+g.name,0,'#17546A',null,12,true),'绘制模块名失败')
    }
    for(const w of wires){
      await guard('page')
      need(await W.create(w.path.flatMap(at),w.net),'连线失败 '+w.net)
    }
    return {symbols,wires}
  }
  async function verify(){
    await settle()
    const coverage=await S.checkComponentOverlaps()
    need(coverage?.pageUuid===target.page&&coverage.checkedCount===parts.length&&
      coverage.overlaps?.length===0&&coverage.uncheckedComponents?.length===0,'元件重叠或未能完整检查')
    const all=await C.getAll()
    for(const b of bindings){
      const comp=all.find(o=>prop(o,'Designator')===b.ref)
      need(comp&&same(pair(prop(comp,'Component')),pair(b))&&same(pair(prop(comp,'Symbol')),b.symbol)&&
        same(pair(prop(comp,'Footprint')),b.footprint),b.ref+' 器件、符号或封装身份改变')
      need(prop(comp,'AddIntoPcb')===true&&prop(comp,'AddIntoBom')===true,b.ref+' 没有加入 PCB 或 BOM')
      if(Object.values(sheet.pins[b.ref]).includes(null)){
        const live=await C.getAllPinsByPrimitiveId(prop(comp,'PrimitiveId'))
        for(const [n,v] of Object.entries(sheet.pins[b.ref]))if(v===null)
          need(live.some(p=>String(prop(p,'PinNumber'))===n&&prop(p,'NoConnected')===true),b.ref+'.'+n+' 缺少 NC 标识')
      }
    }
    const file=await eda.sch_ManufactureData.getNetlistFile('design.enet','EasyEDA')
    need(typeof file?.text==='function','无法读取专业版网表文件')
    const enet=JSON.parse((await file.text()).replace(/^\uFEFF/,''))
    const summary=comparePins(sheet.pins,readEnet(enet,bindings),'原理图网表')
    const erc=await eda.sch_Drc.check(true,false,false)
    await guard('page')
    if(erc!==true){
      const errors=await eda.sch_Drc.check(true,false,true)
      throw Error('原理图严格检查不通过 '+JSON.stringify(errors).slice(0,1200))
    }
    return {target,enet,summary,erc}
  }
  if(action==='draw'||action==='check'){
    const geometry=action==='draw'?await draw():undefined
    return {...await verify(),geometry}
  }
  if(action==='transfer'){
    await verify()
    await guard('page')
    need(await eda.dmt_EditorControl.openDocument(target.pcb),'无法打开关联 PCB')
    await guard('pcb')
    const before=await editor(eda,{action:'capture'})
    need(before.target.doc===target.pcb&&!before.parts.length&&!before.blockers.length&&!before.obstacles.length,'目标 PCB 存在器件、铜或障碍，拒绝自动导入')
    await guard('pcb')
    need(await eda.pcb_Document.importChanges(target.schematic)===true,'官方导入没有返回成功，请检查 PCB')
  }else need(action==='handoff','未知命令')
  await guard('pcb')
  const snapshot=await editor(eda,{action:'capture'})
  const summary=comparePins(sheet.pins,snapshot.parts,'PCB 焊盘')
  const actual=await eda.pcb_PrimitiveComponent.getAll()
  for(const b of bindings){
    const p=actual.find(o=>prop(o,'Designator')===b.ref)
    need(p&&same(pair(prop(p,'Footprint')),b.footprint),b.ref+' PCB 封装不符')
  }
  await guard('pcb')
  need(snapshot.target.project===target.project&&snapshot.target.doc===target.pcb,'PCB 快照身份异常')
  return {snapshot,summary}
}

const helpers={editor,comparePins,readEnet,matchCatalog,wirePlan}
export function bridge(action){
  const methods={}
  if(action!=='handoff')Object.assign(methods,{LIB_Device:['get',...(action==='search'?['search']:[])],LIB_Footprint:['get']})
  if(action!=='search')Object.assign(methods,{DMT_Project:['getCurrentProjectInfo'],DMT_SelectControl:['getCurrentDocumentInfo']})
  if(['draw','check','transfer'].includes(action))Object.assign(methods,{
    SCH_Document:['checkComponentOverlaps','waitForAllDocsConsistent'],SCH_ManufactureData:['getNetlistFile'],
    SCH_Drc:['check'],SCH_PrimitiveComponent:['getAll','getAllPinsByPrimitiveId']})
  if(action==='draw'){
    methods.SCH_PrimitiveComponent.push('create','modify')
    methods.SCH_Primitive=['getPrimitivesBBox']
    for(const k of ['Text','Rectangle','Wire'])methods['SCH_Primitive'+k]=['getAll','create']
  }
  if(action==='transfer')Object.assign(methods,{DMT_EditorControl:['openDocument'],PCB_Document:['importChanges']})
  if(['handoff','transfer'].includes(action)){
    methods.PCB_Primitive=['getPrimitivesBBox']
    methods.PCB_PrimitiveComponent=['getAll','getAllPinsByPrimitiveId']
    for(const k of ['Line','Polyline','Arc','Via','Pour','Region','Pad','Fill'])methods['PCB_Primitive'+k]=['getAll']
  }
  const injected=Object.entries(helpers).map(([key,fn])=>key+':'+fn.toString()).join(',')
  return {methods,program:'async (eda,req)=>('+runDesign.toString()+')(eda,req,{'+injected+'})'}
}
