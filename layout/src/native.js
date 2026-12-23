import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {editor} from './editor.js'
import {check,model,round} from './model.js'
import {moves} from './solver.js'

export const baseline='4.1.128'
function run(bin,args) {
  const p=spawnSync(bin,args,{encoding:'utf8',timeout:210000,windowsHide:true,maxBuffer:64*1024*1024})
  if(p.error?.code==='ENOENT')throw new Error('找不到 '+bin+'，请安装嘉立创 EDA 专业版并设置 LCEDA_BIN 为可执行文件路径。')
  if(p.error)throw p.error
  const out=(p.stdout||'').replace(/^\uFEFF/,'').trim()
  if(p.status!==0)throw new Error((p.stderr||out||'CLI 异常退出').slice(0,1200))
  if(args.includes('--help'))return out||p.stderr
  let result
  try{result=JSON.parse(out)}catch{throw new Error('CLI 未返回标准 JSON，停止操作。'+out.slice(0,200))}
  check(result.ok===true,JSON.stringify(result.error||result).slice(0,900))
  return result.value
}
export class Native {
  constructor(bin=process.env.LCEDA_BIN||'lceda-pro',exec=run){
    this.exec=(...args)=>exec(bin,args)
  }
  doctor(){
    const help=this.exec('--help')
    const version=help.match(/\b\d+\.\d+\.\d+/)?.[0]
    check(version,'无法从 --help 获取产品版本')
    const [x,y,z]=version.split('.').map(Number)
    check(x>4||x===4&&(y>1||y===1&&z>=128),'请升级嘉立创专业版。此原型的目标基线是 '+baseline)
    for(const cmd of ['doctor','doc','session','invoke'])check(help.includes(cmd),'缺少 CLI 命令 '+cmd)
    const d=this.exec('doctor')
    this.version=version
    return {version,connected:d.connected,versionMatch:d.versionMatch,bridgeVersion:d.bridgeVersion}
  }
  ready(action,wait=false,required){
    const d=this.doctor()
    check(d.connected===true&&d.versionMatch===true,'请打开嘉立创客户端并确认 CLI 和编辑器版本匹配 '+JSON.stringify(d))
    if(action==='sessions'){this.exec('session','--help');return}
    const flags=this.exec('invoke','--help')
    for(const f of ['--code-file','--session','--timeout'])check(flags.includes(f),'本机缺少 invoke '+f)
    const api=this.exec('doc','api','--help')
    check(api.includes('--class-name'),'本机 doc api 语法已变更')
    if(required)return this.verifyMethods(required)
    const methods={DMT_Project:['getCurrentProjectInfo'],DMT_SelectControl:['getCurrentDocumentInfo']}
    if(action==='drc')methods.PCB_Drc=['check','checkDetailed']
    else{
      if(action==='route')methods.PCB_Drc=['check','checkDetailed']
      methods.PCB_Primitive=['getPrimitivesBBox']
      methods.PCB_PrimitiveComponent=['getAll','getAllPinsByPrimitiveId',...(action==='apply'?['get','modify']:[])]
      for(const k of ['Line','Polyline','Arc','Via','Pour','Region','Pad','Fill'])methods['PCB_Primitive'+k]=['getAll']
      if(action==='route'){
        methods.PCB_PrimitiveLine=['getAll','create','delete']
        methods.PCB_PrimitiveVia=['getAll','create','delete']
      }
    }
    this.verifyMethods(methods)
  }
  verifyMethods(methods){
    for(const [cls,names] of Object.entries(methods)){
      const doc=JSON.stringify(this.exec('doc','api','--class-name',cls))
      for(const key of names)check(new RegExp('\\b'+key+'\\b').test(doc),'本机文档无法确认 '+cls+'.'+key)
    }
  }
  sessions(){this.ready('sessions');return this.exec('session','list')}
  invoke(session,request,extension){
    check(typeof session==='string'&&session.length&&!session.startsWith('-'),'需要 --session 会话ID')
    this.ready(request.action,request.wait,extension?.methods)
    if(['apply','route','status'].includes(request.action)||extension&&request.version)check(this.version===request.version,'CLI 版本已变更，请重新采集')
    const dir=mkdtempSync(join(tmpdir(),'jlc-layout-'))
    try{
      const file=join(dir,'invoke.js')
      const payload=JSON.stringify(JSON.stringify(request))
      writeFileSync(file,'return await ('+(extension?.program??editor.toString())+')(eda,JSON.parse('+payload+'));',{mode:0o600})
      return this.exec('invoke','--session',session,'--code-file',file,'--timeout','180000')
    }finally{rmSync(dir,{recursive:true,force:true})}
  }
}

const mm=v=>round(v*0.0254)
function outline(raw){
  const edges=[...raw.lines]
  for(const path of raw.outlines){
    if(path[0]==='R'){
      const [,x,y,w,h,a=0,r=0]=path
      check(raw.outlines.length===1&&!edges.length&&[x,y,w,h].every(Number.isFinite)&&w>0&&h>0&&!a&&!r,'仅支持单一无圆角矩形板框')
      return [x,y-h,x+w,y].map(mm)
    }
    const pts=path.filter(v=>v!=='L')
    check(pts.length>=4&&pts.length%2===0&&pts.every(Number.isFinite),'暂不支持曲线或复杂板框')
    for(let i=2;i<pts.length;i+=2)edges.push(pts.slice(i-2,i+2))
  }
  check(edges.length===4,'需要一条闭合矩形折线或 4 条板框直线')
  const corners=new Set(),sides=new Set()
  for(const [x,y,u,v] of edges){
    check([x,y,u,v].every(Number.isFinite)&&(x===u)!==(y===v),'只支持正交矩形')
    corners.add(x+','+y);corners.add(u+','+v)
    sides.add([x+','+y,u+','+v].sort().join('/'))
  }
  const xx=edges.flatMap(e=>[e[0],e[2]]),yy=edges.flatMap(e=>[e[1],e[3]])
  check(corners.size===4&&sides.size===4&&new Set(xx).size===2&&new Set(yy).size===2,'板框未闭合')
  return [Math.min(...xx),Math.min(...yy),Math.max(...xx),Math.max(...yy)].map(mm)
}
export function fromRaw(raw){
  check(raw.blockers.length===0,'检测到走线、铺铜、过孔或不支持的图元，请使用未布线副本。'+raw.blockers.slice(0,4).join(', '))
  return {name:'PCB · '+raw.target.doc,units:'mm',bounds:outline(raw),parts:raw.parts.map(p=>({
    id:p.id,ref:p.ref,x:mm(p.x),y:mm(p.y),angle:p.rotation,locked:p.locked,layer:p.layer,
    tht:p.pads.some(q=>q.layer===12),
    box:p.bbox.map((v,i)=>mm(v-(i%2?p.y:p.x))),
    pads:p.pads.map(q=>({pin:q.pin,net:q.net,layer:q.layer,dx:mm(q.x-p.x),dy:mm(q.y-p.y)}))
  }))}
}
// Convert a reviewed routing plan (mm) to one guarded copper write request (mil).
export function routeRequest(plan){
  check(plan?.snapshot&&plan.routing,'缺少布线计划')
  check(!(plan.routing.issues||[]).length,'布线结果存在间距问题，拒绝写入')
  const mil=x=>Math.round(x/0.0254),ops=[]
  for(const t of plan.routing.tracks){
    check([1,2].includes(t.layer)&&t.width>0&&typeof t.net==='string','走线字段无效')
    for(let i=1;i<t.points.length;i++){
      const a=t.points[i-1],b=t.points[i]
      if(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-9)continue
      ops.push({kind:'track',x1:mil(a[0]),y1:mil(a[1]),x2:mil(b[0]),y2:mil(b[1]),width:mil(t.width),layer:t.layer,net:t.net})
    }
  }
  for(const v of plan.routing.vias)ops.push({kind:'via',x:mil(v.x),y:mil(v.y),diameter:mil(v.diameter),drill:mil(v.drill),net:v.net})
  check(ops.length,'没有可写入的铜线或过孔')
  check(ops.length<=20000,'铜线原语超过单次写入上限，请分板或降低复杂度')
  return {action:'route',version:plan.cliVersion,snapshot:plan.snapshot,operations:ops}
}
export const withObstacles=(raw,rules)=>({...rules,keepouts:[...(rules.keepouts||[]),...raw.obstacles.map(b=>b.map(mm))]})
export function applyRequest(plan,rank){
  check(plan.native,'离线案例不可写回')
  const {snapshot,version}=plan.native
  const board=fromRaw(snapshot)
  check(JSON.stringify(board)===JSON.stringify(plan.board),'工程数据和快照不一致')
  const rules=withObstacles(snapshot,plan.native.custom)
  check(JSON.stringify(rules)===JSON.stringify(plan.rules),'约束发生变化，请重新预览')
  const m=model(board,rules),a=plan.candidates[rank-1]?.poses
  check(a,'不存在的候选方案')
  const operations=moves(m,a).map(o=>({id:o.id,ref:o.ref,layer:o.layer,to:[round(o.x/0.0254),round(o.y/0.0254),o.angle]}))
  check(operations.length,'选定方案没有移动项')
  return {action:'apply',snapshot,version,operations}
}
