import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {parseArgs} from 'node:util'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Native,fromRaw,withObstacles} from '../layout/src/native.js'
import {floorSolve} from '../layout/src/global.js'
import {preview} from '../layout/src/preview.js'
import {open,seal,validateBom,compile,comparePins,reviewText,need} from './selection.mjs'
import {shortlist} from './shortlist.mjs'
import {bridge} from './host.mjs'
import {picture} from './preview.mjs'

const help='JLC Design · 选型 → 原理图 → PCB\n'+
'  demo                                  离线测试，不调用 EDA\n'+
'  search --key 型号或立创编号 [--count 6]   查询官方器件库\n'+
'  shortlist --options 候选表.json         对照参数和封装，生成已选择的 BOM\n'+
'  review --bom 选型表.json                回查型号、立创编号与封装\n'+
'  plan --review review.json --confirm 选型码 --circuit 连接表.json\n'+
'  draw --plan schematic.json --confirm 绘图码   写入空白原理图并回读\n'+
'  check --plan schematic.json              只读检查已画好的原理图\n'+
'  transfer --verified verified.json --confirm 转板码  导入空白关联 PCB\n'+
'  handoff --verified verified.json [--rules 约束.json] 核对 PCB 并计算布局\n'+
'  demo、shortlist 和 plan 离线运行，其他命令需要 --session ID。可选 --out 新目录和 --bin 路径。'
const read=f=>{need(f,'缺少输入文件，参见 --help');return JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''))}
const example=name=>read(new URL('examples/'+name+'.json',import.meta.url))
function grouped(sheet,rules={}){
  // Carry reviewed schematic groups into the PCB optimizer as soft regions.
  if(rules.floorplan!==undefined&&(!rules.floorplan||typeof rules.floorplan!=='object'||Array.isArray(rules.floorplan)))throw Error('无效的 floorplan 约束')
  const blocks=Object.fromEntries(sheet.groups.map(({name},i)=>[
    String(i+1).padStart(2,'0')+' '+name,sheet.items.filter(t=>t.group===i).map(t=>t.ref)]))
  return {...rules,floorplan:{blocks,...rules.floorplan}}
}
export function main(args,api){
  const {values:v,positionals}=parseArgs({args,allowPositionals:true,options:{
    ...Object.fromEntries('session bin out key count options bom circuit review confirm plan verified rules'.split(' ').map(k=>[k,{type:'string'}])),help:{type:'boolean'}}})
  if(v.help||!positionals.length)return {usage:help}
  const [action]=positionals
  need(positionals.length===1&&['search','shortlist','review','plan','draw','check','transfer','handoff','demo'].includes(action),help)
  const root=resolve(v.out||join('runs',action+'-'+Date.now()))
  need(!existsSync(root),'输出目录已存在，请选择新的目录')
  const client=api??new Native(v.bin)
  const online=!['demo','shortlist','plan'].includes(action)
  if(online)need(v.session,'请提供 --session ID')
  const call=params=>client.invoke(v.session,{action,...params},bridge(action))
  const save=(file,x)=>writeFileSync(join(root,file),typeof x==='string'?x:JSON.stringify(x,null,2)+'\n',{flag:'wx'})
  const folder=()=>mkdirSync(root,{recursive:true})
  const code=r=>r.digest.slice(0,12)
  function selection(bom,bindings){
    const {csv,md}=reviewText(bom,bindings)
    save('selection.md',md);save('bom.csv',csv)
  }
  function sketch(plan){
    const result=picture(plan)
    save('schematic.svg',result.svg)
    return result.warning||undefined
  }
  if(action==='shortlist'){
    const result=shortlist(read(v.options))
    folder();save('comparison.json',result.rows)
    if(result.bom)save('bom.json',result.bom)
    return {root,pending:result.pending,ready:!!result.bom,comparison:result.rows.map(({ref,mpn,lcsc,chosen,problems})=>({ref,mpn,lcsc,chosen,problems}))}
  }
  if(action==='search'){
    const count=Number(v.count??6)
    need(v.key?.trim()&&Number.isInteger(count)&&count>=1&&count<=20,'请给出检索词和 1–20 条结果数')
    const response=call({key:v.key,count})
    folder();save('candidates.json',response)
    return {root,...response}
  }
  if(action==='review'){
    const bom=validateBom(read(v.bom))
    const info=call({bom})
    const r=seal('selection',{bom,...info,version:client.version,session:v.session})
    folder();selection(bom,r.payload.bindings);save('review.json',r)
    return {root,target:info.target,parts:bom.parts.length,selectionConfirm:code(r),next:'核对 selection.md、bom.csv 与数据手册，再执行 plan'}
  }
  if(action==='plan'){
    const chosen=open(read(v.review),'selection',v.confirm??'')
    const sheet=compile(validateBom(chosen.bom),read(v.circuit))
    const r=seal('schematic',{...chosen,sheet})
    folder();save('schematic.json',r)
    return {root,target:chosen.target,warning:sketch(r.payload),nets:sheet.nets,drawConfirm:code(r)}
  }
  if(action==='demo'){
    const bom=validateBom(example('bom'),false),sheet=compile(bom,example('circuit')),board=example('board')
    const bindings=bom.parts.map(p=>({symbol:{uuid:p.symbol},footprint:{uuid:p.package}}))
    const summary=comparePins(sheet.pins,board.parts,'示例焊盘')
    const p=floorSolve(board,grouped(sheet))
    folder();selection(bom,bindings)
    const warning=sketch({bom,sheet})
    save('connections.json',sheet.nets);save('preview.html',preview([p]))
    save('offline.json',{demo:true,summary,warning,layout:p.candidates[0]})
    return {root,warning,summary,unconnected:p.candidates[0].route.missed,mode:'离线示意与模拟板，未调用 EDA'}
  }
  const verifyOnly=action==='check'||action==='handoff'
  const first=action==='draw'||action==='check'
  const record=read(first?v.plan:v.verified)
  const data=open(record,first?'schematic':'verified',verifyOnly?undefined:v.confirm??'')
  const plan=first?data:data.plan
  validateBom(plan.bom)
  need(v.session===plan.session&&plan.version,'会话已更换，请重新核对选型')
  if(!first)need(data.erc===true,'原理图未通过检查')
  folder()
  save('request.json',{action,target:plan.target,source:record.digest})
  let result
  try{result=call({plan,version:plan.version})}
  catch(e){
    const msg=e.message.trim()+(verifyOnly?'':'。写入可能只完成一部分，请检查工程副本，勿重复执行。')
    save('failure.txt',msg);throw Error(msg)
  }
  if(first){
    need(result.erc===true,'严格检查未通过')
    save('actual.enet',result.enet)
    if(result.geometry)save('geometry.json',result.geometry)
    const r=seal('verified',{plan,erc:true,summary:result.summary})
    save('verified.json',r)
    return {root,summary:result.summary,erc:true,transferConfirm:code(r),next:'检查原理图并在编辑器保存。仅在目标 PCB 为空时使用 transfer'}
  }
  const native={session:v.session,version:plan.version,snapshot:result.snapshot}
  save('capture.json',native)
  if(action==='transfer')return {root,summary:result.summary,next:'核对导入结果，设置矩形板框，摆放并锁定接口和机械件，然后在该 PCB 执行 handoff'}
  const board=fromRaw(native.snapshot),custom=grouped(plan.sheet,v.rules?read(v.rules):{})
  const p=floorSolve(board,withObstacles(native.snapshot,custom))
  p.native={...native,custom}
  const digest=createHash('sha256').update(JSON.stringify(p)).digest('hex')
  save('board.json',board);save('preview.html',preview([p]));save('plan.json',{...p,digest})
  return {root,summary:result.summary,unconnected:p.candidates[0].route.missed,layoutConfirm:digest.slice(0,12)}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const result=main(process.argv.slice(2));console.log(result.usage??JSON.stringify(result,null,2))}
  catch(e){console.error(e.message);process.exitCode=1}
}
