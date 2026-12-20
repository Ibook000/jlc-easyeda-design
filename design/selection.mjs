import {arrange} from "./arrange.mjs"
import {createHash} from 'node:crypto'
export function need(ok,message){if(!ok)throw Error(message)}
export function seal(stage,payload){
  const record={format:1,stage,payload}
  return {...record,digest:createHash('sha256').update(JSON.stringify(record)).digest('hex')}
}
export function open(record,stage,confirm){
  need(record?.format===1&&record.stage===stage&&seal(stage,record.payload).digest===record.digest,'文件类型不符或内容已改变，请重新生成 '+stage)
  if(confirm!==undefined)need(confirm===record.digest.slice(0,12),'请核对内容后提供正确的 --confirm 校验码')
  return record.payload
}
export function validateBom(bom,live=true){
  const text=v=>typeof v==='string'&&v===v.trim()&&v.length&&!/[\x00-\x1f]/.test(v)&&!/^(?:TBD|TODO|待定|未知|待确认|\?+|N\/A)$/i.test(v)
  need(text(bom?.title)&&text(bom.requirements)&&Array.isArray(bom.parts)&&bom.parts.length,'缺少设计名称、需求或选型表')
  need(!live||!bom.fixture,'示例器件禁止用于真实工程')
  const refs=new Set(),byId=new Map()
  for(const p of bom.parts){
    need(text(p.ref)&&/^[A-Z]+[0-9]+[A-Z]?$/.test(p.ref)&&!refs.has(p.ref),'位号错误或重复 '+p.ref)
    refs.add(p.ref)
    for(const k of ['role','manufacturer','mpn','lcsc','package','value','datasheet','reason','libraryUuid','uuid'])
      need(text(p[k]),p.ref+' 缺少或尚未确定 '+k)
    need(!live||/^C[1-9]\d+$/.test(p.lcsc),p.ref+' 立创编号无效')
    need(Array.isArray(p.pins)&&p.pins.length&&p.pins.every(v=>text(v)&&/^[A-Za-z0-9_+-]+$/.test(v))&&new Set(p.pins).size===p.pins.length,p.ref+' 需逐个给出不重复的引脚编号')
    need(['header','resistor','capacitor','led','ic','diode',undefined].includes(p.symbol),p.ref+' 未知的示意符号')
    if(['resistor','capacitor','led','diode'].includes(p.symbol))need(p.pins.length===2,p.ref+' 仅支持双引脚简图')
    const ident=JSON.stringify([p.manufacturer,p.mpn,p.package,p.uuid,p.libraryUuid,p.value,[...p.pins].sort()])
    need(!byId.has(p.lcsc)||byId.get(p.lcsc)===ident,p.ref+' 相同立创编号的参数不一致')
    byId.set(p.lcsc,ident)
    need(Array.isArray(p.checks)&&p.checks.length,p.ref+' 缺少关键选型条件')
    for(const c of p.checks){
      const {name,actual,op,limit,unit}=c
      need(text(name)&&text(unit)&&Number.isFinite(actual)&&Number.isFinite(limit)&&['>=','<=','='].includes(op),p.ref+' 无效参数比较')
      need(op==='>='?actual>=limit:op==='<='?actual<=limit:actual===limit,p.ref+' '+name+' 未满足 '+op+limit+unit)
    }
  }
  return bom
}

// This function also runs inside the editor. It must have no module dependencies.
export function matchCatalog(parts,catalog){
  return parts.map(p=>{
    const found=catalog.filter(d=>d.uuid===p.uuid&&d.libraryUuid===p.libraryUuid)
    if(found.length!==1)throw Error(p.ref+' 库器件不存在或匹配不唯一')
    const d=found[0]
    for(const key of ['manufacturer','mpn','lcsc','package']){
      if(!d[key]||d[key]!==p[key])throw Error(p.ref+' 库数据不符 '+key+'，实际为 '+(d[key]||'未知'))
    }
    if(d.multi||!d.symbol?.uuid||!d.symbol.libraryUuid||!d.footprint?.uuid||!d.footprint.libraryUuid)
      throw Error(p.ref+' 多子件或缺少符号与封装关联')
    return {ref:p.ref,uuid:d.uuid,libraryUuid:d.libraryUuid,symbol:d.symbol,footprint:d.footprint}
  })
}
export function reviewText(bom,bindings){
  const cell=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('|','&#124;')
  const rows=bom.parts.map((p,i)=>[p.ref,p.role,p.value,p.manufacturer,p.mpn,p.lcsc,p.package,p.reason,
    p.checks.map(c=>c.name+' '+c.actual+c.unit+' '+c.op+' '+c.limit+c.unit).join('，'),p.datasheet,p.pins.join(' / '),
    bindings[i].symbol.uuid,bindings[i].footprint.uuid])
  const head=['位号','功能','参数','厂商','型号','立创编号','封装','选型依据','条件核算','数据手册','引脚','符号 UUID','封装 UUID']
  const table=[head,head.map(()=>'---'),...rows].map(row=>'| '+row.map(cell).join(' | ')+' |').join('\n')
  const str=v=>'"'+String(v).replace(/^[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"'
  const csv='\ufeff'+[head,...rows].map(row=>row.map(str).join(',')).join('\r\n')+'\r\n'
  return {csv,md:'# '+cell(bom.title)+' · 器件选型\n\n'+cell(bom.requirements)+'\n\n'+(bom.fixture?'离线演示。编号与库数据均为模拟值，不可采购或导入工程。':'已比对器件库身份。关键参数、数据手册与选用理由由设计者提供，签认前请核实原始资料、引脚定义、供货和替代料。')+'\n\n'+table+'\n'}
}
export function compile(bom,circuit){
  const seen=new Set(),netlist=new Map(),byRef=new Map(bom.parts.map(p=>[p.ref,p]))
  const {modules,pins,rotate={},origin=[60,-80],columns=3,cell=[150,150],limit=[1480,950]}=circuit
  const pair=a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)
  need(pair(origin)&&pair(limit)&&limit.every(v=>v>0)&&pair(cell)&&cell.every(v=>v>=100)&&Number.isInteger(columns)&&columns>=1,'图框或栅格错误')
  need(Array.isArray(modules)&&modules.length>0&&pins&&Object.keys(pins).length===byRef.size&&Object.keys(rotate).every(k=>byRef.has(k)),'功能区或连接表不完整')
  const gap=26,groups=[],items=[]
  let x=0,y=0,height=0,width=0
  for(const [i,mod] of modules.entries()){
    need(!!mod.rows!==!!mod.refs,"每个模块选择 rows 或 refs 之一")
    const g=mod.rows?mod:{...mod,rows:arrange(mod,pins)}
    need(typeof g.name==='string'&&g.name.trim()&&Array.isArray(g.rows)&&g.rows.length&&g.rows.every(row=>Array.isArray(row)&&row.length)&&g.rows.flat().some(Boolean),'无效模块 '+(i+1))
    const w=Math.max(...g.rows.map(r=>r.length))*cell[0]+32,h=g.rows.length*cell[1]+80
    need(g.name.length*12<w-45,'模块名过长 '+g.name)
    if(i&&(!(i%columns)||x+w>limit[0])){x=0;y=height+gap}
    need(x+w<=limit[0]&&y+h<=limit[1],'超出所选图框可用区域。请调整模块行列或换用更大的图纸')
    groups.push({name:g.name,x,y,w,h})
    for(const [j,row] of g.rows.entries())for(const [k,ref] of row.entries()){
      if(ref===null)continue
      need(byRef.has(ref)&&!seen.has(ref),'未选型或重复位号 '+ref)
      seen.add(ref)
      const p=byRef.get(ref),map=pins[ref],rotation=rotate[ref]??0
      need([0,90,180,270].includes(rotation),ref+' 旋转无效')
      need(map&&typeof map==='object'&&!Array.isArray(map)&&Object.keys(map).length===p.pins.length&&p.pins.every(n=>Object.hasOwn(map,n)),ref+' 引脚表与选型不一致')
      for(const n of p.pins){
        const net=map[n]
        if(net===null)continue
        need(typeof net==='string'&&/^[\p{L}\p{N}_.+/#-]+$/u.test(net)&&net.length<=64,ref+'.'+n+' 网络名无效，悬空请显式填 null')
        if(!netlist.has(net))netlist.set(net,[])
        netlist.get(net).push(ref+'.'+n)
      }
      items.push({ref,group:i,x:x+16+(k+.5)*cell[0],y:y+55+(j+.5)*cell[1],rotation})
    }
    width=Math.max(width,x+w);height=Math.max(height,y+h);x+=w+gap
  }
  // Equal-height module frames in the same row; center the shorter columns.
  for(const [i,g] of groups.entries()){
    const h=Math.max(...groups.filter(q=>q.y===g.y).map(q=>q.h))
    for(const t of items)if(t.group===i)t.y+=(h-g.h)/2
    g.h=h
  }
  need(seen.size===byRef.size,'存在尚未排入原理图的器件')
  for(const [name,ends] of netlist)need(ends.length>=2,'单端网络 '+name+' '+ends[0])
  need(netlist.size,'未指定连接')
  return {groups,origin,items,pins,width,height,nets:Object.fromEntries(netlist)}
}

// Normalise .enet 2.0 and pin arrays without guessing which way a symbol faces.
export function comparePins(expected,actual,source){
  const errors=[],seen=new Set()
  for(const {ref,pads} of actual){
    if(!Object.hasOwn(expected,ref)||seen.has(ref)){errors.push('多余或重复位号 '+ref);continue}
    seen.add(ref)
    const found=new Set()
    for(const {pin,net} of pads){
      const n=String(pin),id=ref+'.'+n
      if(found.has(n)||!Object.hasOwn(expected[ref],n))errors.push('多余或重复引脚 '+id)
      else if(typeof net!=='string'||net!==(expected[ref][n]??''))errors.push(id+' 预期 '+(expected[ref][n]??'NC')+'，实际 '+(net??'未知'))
      found.add(n)
    }
    for(const n of Object.keys(expected[ref]))if(!found.has(n))errors.push('缺少引脚 '+ref+'.'+n)
  }
  for(const ref of Object.keys(expected))if(!seen.has(ref))errors.push('缺少位号 '+ref)
  if(errors.length)throw Error(source+' 不一致，'+errors.slice(0,12).join('，'))
  return {parts:seen.size,pins:actual.reduce((n,p)=>n+p.pads.length,0)}
}
export function readEnet(enet,bindings){
  if(!enet?.components||typeof enet.components!=='object')throw Error('无法识别 .enet 网表结构')
  return Object.values(enet.components).map(c=>{
    const ref=c.props?.Designator,selected=bindings.find(b=>b.ref===ref)
    if(!selected||!c.pinInfoMap)throw Error('网表器件或引脚表未知 '+ref)
    for(const [key,id] of [['Device',selected.uuid],['Symbol',selected.symbol.uuid],['Footprint',selected.footprint.uuid]])
      if(c.props[key]!==id)throw Error(ref+' 网表 '+key+' 与选型不符')
    if(c.props['Add into PCB']==='no'||c.props['Add into BOM']==='no')throw Error(ref+' 被排除出 PCB 或 BOM')
    return {ref,pads:Object.values(c.pinInfoMap).map(q=>({pin:q.number,net:q.net}))}
  })
}
