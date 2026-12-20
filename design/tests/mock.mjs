// Independent mock. Derive nets from delivered wire endpoints, never from the plan's pin map.
import {readFileSync,writeFileSync} from 'node:fs'
const read=p=>JSON.parse(readFileSync(p,'utf8'))
const board=read(new URL('../examples/board.json',import.meta.url))
export function mock(s){
  const libraryUuid='demo'
  const link=uuid=>({uuid,libraryUuid})
  const device=p=>({...link(p.uuid),name:p.value,property:{manufacturer:p.manufacturer,manufacturerId:p.mpn,supplierId:p.lcsc},
    association:{symbol:link('s-'+p.uuid),footprint:link('f-'+p.uuid)},subPartNames:[]})
  const pins=c=>[1,2].map((n,i)=>({pinNumber:String(n),x:c.x,y:c.y+(i?-36:36)}))
  const getNet=(x,y)=>s.wires.find(w=>w.line.some((v,i)=>i%2===0&&v===x&&w.line[i+1]===y))?.net??''
  const netlist=()=>({version:'2.0.0',components:Object.fromEntries(s.schematic.map(c=>[c.primitiveId,{
    props:{Designator:c.designator,Device:c.component.uuid,Symbol:c.symbol.uuid,Footprint:c.footprint.uuid},
    pinInfoMap:Object.fromEntries(pins(c).map(p=>[p.pinNumber,{number:p.pinNumber,net:getNet(p.x,p.y)}]))
  }]))})
  const arr=()=>({getAll:()=>[],create:()=>({})})
  const eda={
    lib_Device:{search:key=>s.bom.parts.filter(p=>p.mpn.includes(key)).map(device),get:id=>device(s.bom.parts.find(p=>p.uuid===id))},
    lib_Footprint:{get:id=>({...link(id),name:s.bom.parts.find(p=>'f-'+p.uuid===id).package})},
    dmt_Project:{getCurrentProjectInfo:()=>({uuid:'example',data:[{pcb:{uuid:'pcb'},schematic:{uuid:'sch',page:[{uuid:'sheet'}]}}]})},
    dmt_SelectControl:{getCurrentDocumentInfo:()=>({uuid:s.active})},
    dmt_EditorControl:{openDocument:id=>{s.active=id;return 'tab'}},
    sch_PrimitiveComponent:{
      getAll:()=>s.schematic,
      create:(component,x,y,_sub,rotation,_mirror,addIntoBom,addIntoPcb)=>{
        const c={component,x,y,rotation,addIntoPcb,addIntoBom,primitiveId:'e'+s.schematic.length,
          symbol:link('s-'+component.uuid),footprint:link('f-'+component.uuid)}
        s.schematic.push(c)
        if(s.switch)s.active='other'
        return c
      },
      modify:(id,props)=>Object.assign(s.schematic.find(c=>c.primitiveId===id),props),
      getAllPinsByPrimitiveId:id=>pins(s.schematic.find(c=>c.primitiveId===id))
    },
    sch_Primitive:{getPrimitivesBBox:([id])=>{
      const c=s.schematic.find(c=>c.primitiveId===id)
      return {minX:c.x-20,maxX:c.x+20,minY:c.y-36,maxY:c.y+36}
    }},
    sch_PrimitiveText:arr(),sch_PrimitiveRectangle:arr(),
    sch_PrimitiveWire:{getAll:()=>s.wires,create:(line,net)=>{s.wires.push({line,net});return {}}},
    sch_Document:{
      checkComponentOverlaps:()=>({pageUuid:'sheet',checkedCount:s.schematic.length,overlaps:s.overlap?[1]:[],uncheckedComponents:[]}),
      waitForAllDocsConsistent:()=>({ok:!s.timeout})
    },
    sch_ManufactureData:{getNetlistFile:(name,kind)=>{
      if(kind!=='EasyEDA')throw Error('invalid format')
      return {text:()=>JSON.stringify(netlist())}
    }},
    sch_Drc:{check:(strict,ui,details)=>details?[{type:'warning'}]:strict&&!ui&&!s.failed},
    pcb_Document:{importChanges:id=>{
      if(id!=='sch'||s.active!=='pcb')throw Error('wrong board')
      s.imports++
      s.pcb=s.schematic.map((c,i)=>{
        const b=board.parts.find(o=>o.ref===c.designator)
        return {primitiveId:'p'+i,designator:c.designator,footprint:c.footprint,x:b.x/.0254,y:b.y/.0254,
          rotation:0,primitiveLock:b.locked,layer:1,box:b.box,pads:b.pads.map(q=>({
            padNumber:q.pin,net:q.net,x:(b.x+q.dx)/.0254,y:(b.y+q.dy)/.0254,layer:b.tht?12:1}))}
      })
      return true
    }},
    pcb_PrimitiveComponent:{getAll:()=>s.pcb,getAllPinsByPrimitiveId:id=>s.pcb.find(c=>c.primitiveId===id).pads},
    pcb_Primitive:{getPrimitivesBBox:([id])=>{
      const p=s.pcb.find(c=>c.primitiveId===id),[l,b,r,t]=p.box.map(v=>v/.0254)
      return {minX:p.x+l,minY:p.y+b,maxX:p.x+r,maxY:p.y+t}
    }}
  }
  for(const name of ['Line','Arc','Region','Pad','Pour','Fill','Via'])eda['pcb_Primitive'+name]=arr()
  eda.pcb_PrimitivePolyline={getAll:()=>[{layer:11,primitiveId:'rect',polygon:['R',0,18/.0254,32/.0254,18/.0254,0,0]}]}
  return eda
}
if(process.argv[2]==='--fixture'){
  const [stateFile,file]=process.argv.slice(3),s=read(stateFile)
  try{
    const fn=new (async()=>{}).constructor('eda',readFileSync(file,'utf8'))
    const result=await fn(mock(s))
    console.log(JSON.stringify(result))
  }catch(e){console.error(e.message);process.exitCode=1}
  finally{writeFileSync(stateFile,JSON.stringify(s))}
}
