#!/usr/bin/env node
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {createHash} from 'node:crypto'
import {check,model} from './src/model.js'
import {feedbackFrom} from './src/coroute.js'
import {floorSolve as solve} from './src/global.js'
import {preview} from './src/preview.js'
import {routePreview} from './src/routeview.js'
import {routeBoard} from './src/ownroute.js'
import {Native,fromRaw,withObstacles,applyRequest,routeRequest} from './src/native.js'

const base=fileURLToPath(new URL('.',import.meta.url))
const json=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const save=(p,v)=>writeFileSync(p,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n',{flag:'wx'})
const sha=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex')
const log=v=>console.log(JSON.stringify(v,null,2))
const help='JLC Layout Lab · Node 20+（自研布线 v2）\n'+
'  node cli.js demo [--out 目录]\n'+
'  node cli.js solve --board examples/ne555.json --rules examples/ne555.rules.json [--out 新目录]\n'+
'  node cli.js doctor | sessions\n'+
'  node cli.js live --session ID [--rules rules.json] --out 新目录\n'+
'  node cli.js capture --session ID --out 新目录\n'+
'  node cli.js plan --capture 目录/capture.json [--rules rules.json] --out 新目录\n'+
'  node cli.js apply --plan 目录/plan.json --session ID --rank 1 --confirm 预览校验码\n'+
'  node cli.js route --receipt 目录/receipt.json --session ID --confirm 布局校验码 [--out 目录]\n'+
'  node cli.js apply-route --plan 目录/route-plan.json --session ID --confirm 布线校验码 [--out 目录]\n'+
'  node cli.js route-demo --board examples/ne555.json [--rules 规则.json] --out 新目录\n'+
'  node cli.js plan --capture 原始目录/capture.json --feedback 目录/receipt.json --out 新目录\n'+
'  node cli.js drc --session ID\n'+
'  布线由项目自己的几何感知双层路由器完成（默认线宽 0.20、间距 0.20、过孔 0.60/0.30 mm，可用 routing.widths 按网络覆盖），不再调用官方自动布线。只有 apply-route 会写入铜线，写前探测创建/删除接口，写后回读并跑官方 DRC，失败反序回滚。\n  默认启用全局分区。--fast 仅用分区搜索，--compare 强制计算 v0.3 对照。--v03 只运行对照算法。\n  默认启用双层试布线和电气优化。--electrical-probes 96 调节电气微调预算。--legacy 使用 v0.2。可用 --placement-only 跳过，--probes 90 设置试布线微调预算。\n  搜索参数 --seed 73 --trials 5 --steps 10000。指定可执行文件 --bin 路径或 LCEDA_BIN。'
function main(){
  const {positionals:[cmd],values:v}=parseArgs({allowPositionals:true,options:{
    ...Object.fromEntries(['out','board','rules','bin','session','capture','plan','rank','confirm','seed','trials','steps','receipt','job','feedback','probes','electrical-probes'].map(k=>[k,{type:'string'}])),
    fast:{type:'boolean'},compare:{type:'boolean'},v03:{type:'boolean'},legacy:{type:'boolean'},help:{type:'boolean'},wait:{type:'boolean'},'placement-only':{type:'boolean'}
  }})
  if(!cmd||v.help){console.log(help);return}
  if(cmd==='live'&&!v.session)v.session=process.env.JLC_LAYOUT_SESSION?.trim()
  const api=new Native(v.bin)
  const opts=Object.fromEntries(['seed','trials','steps','probes'].filter(k=>v[k]!=null).map(k=>[k,Number(v[k])]))
  opts.fast=!!v.fast;opts.compare=!!v.compare;opts.v03=!!v.v03
  check([v.fast||v.compare,v.legacy,v.v03,v['placement-only']].filter(Boolean).length<=1,'运行模式互斥')
  opts.legacy=!!v.legacy
  if(v['electrical-probes']!==undefined)opts.electricalProbes=Number(v['electrical-probes'])
  check(opts.electricalProbes===undefined||!v.legacy&&!v['placement-only'],'电气微调参数与旧版模式冲突')
  opts.placementOnly=!!v['placement-only']
  check(!v.feedback||cmd==='plan'&&!opts.placementOnly,'反馈仅可用于启用试布线的 plan 命令')
  const root=resolve(v.out||join('runs',cmd+'-'+Date.now()))
  function folder(){
    check(!existsSync(root),'为避免覆盖，请用新的输出目录 '+root)
    mkdirSync(root,{recursive:true})
    return root
  }
  if(cmd==='doctor'){log(api.doctor());return}
  if(cmd==='sessions'){log(api.sessions());return}
  if(cmd==='drc'){
    const result=api.invoke(v.session,{action:'drc'})
    log(result);if(result?.pass!==true)process.exitCode=2
    return
  }
  let live
  if(cmd==='capture'||cmd==='live'){
    const raw=api.invoke(v.session,{action:'capture'})
    folder()
    const native={snapshot:raw,session:v.session,version:api.version}
    save(join(root,'capture.json'),native)
    const b=fromRaw(raw)
    save(join(root,'board.json'),b)
    const custom=v.rules?json(v.rules):{fixed:[],gap:0.38,edge:0.4,grid:0.25,groups:[],pairs:[],zones:{},keepouts:[]}
    save(join(root,'rules.json'),custom)
    log({root,target:raw.target,bounds:b.bounds,parts:b.parts.length})
    if(cmd==='capture')return
    live={native,custom,b}
  }
  if(cmd==='route'){
    const {digest,...receipt}=json(v.receipt)
    check(receipt.applied===true&&receipt.after&&digest===sha(receipt)&&v.confirm===digest.slice(0,12),'请提供成功的写回收据和布局校验码')
    check(v.session&&v.session===receipt.session,'布线会话不匹配')
    const board=fromRaw(receipt.after)
    const rules=receipt.rules||{}
    const m=model(board,rules)
    const routing=routeBoard(m,m.initial)
    const cliVersion=api.version||api.doctor().version
    const body={format:'route-plan/1',version:'2.0.0',session:v.session,cliVersion,name:board.name,board,rules,
      snapshot:receipt.after,captureHash:receipt.captureHash,target:receipt.after.target,routing}
    const d=sha(body)
    folder()
    save(join(root,'route-plan.json'),{...body,digest:d})
    save(join(root,'preview.html'),routePreview(body))
    log({root,links:routing.links,missed:routing.missed,viaCount:routing.viaCount,mm:routing.mm,tracks:routing.tracks.length,
      issues:routing.issues.length,issueSamples:routing.issues.slice(0,4).map(x=>x.detail),failed:routing.failed.map(f=>[f.net,f.reason]),writeConfirm:d.slice(0,12),
      info:'检查 preview.html 后用 writeConfirm 执行 apply-route；只有 apply-route 会写入铜线。'})
    return
  }
  if(cmd==='apply-route'){
    const plan=json(v.plan),{digest,...body}=plan
    check(digest===sha(body)&&v.confirm===digest.slice(0,12),'校验码错误或布线计划已改变，请重新运行 route')
    check(v.session&&plan.session===v.session,'只能写入生成计划所用会话')
    check(plan.cliVersion===api.version||plan.cliVersion===api.doctor().version,'CLI 版本已变更，请重新采集并布线')
    const req=routeRequest(plan)
    folder()
    save(join(root,'route-plan.json'),plan)
    let res
    try{res=api.invoke(v.session,req)}catch(e){throw Error(e.message+'。请核查当前 PCB 后再操作，超时不代表写入已停止。')}
    const nets=new Map()
    for(const t of plan.routing.tracks)for(let i=1;i<t.points.length;i++){
      const a=t.points[i-1],b=t.points[i],len=Math.hypot(a[0]-b[0],a[1]-b[1])
      if(len<1e-9)continue
      if(!nets.has(t.net))nets.set(t.net,{name:t.net,lines:0,lineMM:0,vias:0})
      const n=nets.get(t.net);n.lines++;n.lineMM+=len
    }
    for(const via of plan.routing.vias){
      if(!nets.has(via.net))nets.set(via.net,{name:via.net,lines:0,lineMM:0,vias:0})
      nets.get(via.net).vias++
    }
    const list=[...nets.values()].map(n=>({...n,lineMM:Math.round(n.lineMM*1e6)/1e6}))
    const measurements={nets:list,straightMM:Math.round(list.reduce((s,n)=>s+n.lineMM,0)*1e6)/1e6,viaCount:plan.routing.vias.length}
    const receipt={...res,version:api.version,session:v.session,captureHash:plan.captureHash,state:'completed',partial:false,
      target:plan.snapshot.target,measurements}
    const code=sha(receipt)
    save(join(root,'receipt.json'),{...receipt,digest:code})
    check(res?.applied===true,'未确认成功，请核查收据与工程。'+JSON.stringify(res).slice(0,600))
    log({root,applied:res.applied,written:res.written,drc:res.drc,info:'铜线已写入并回读，请人工复核后手动保存；写入结果不替代原生 DRC。'})
    return
  }
  if(cmd==='route-demo'){
    const board=json(v.board),rules=v.rules?json(v.rules):{}
    const m=model(board,rules)
    const routing=routeBoard(m,m.initial)
    const body={format:'route-plan/1',version:'2.0.0',demo:true,name:board.name,board,rules,poses:m.initial,snapshot:null,target:null,routing}
    folder()
    save(join(root,'route-plan.json'),body)
    save(join(root,'preview.html'),routePreview(body))
    log({root,links:routing.links,missed:routing.missed,viaCount:routing.viaCount,mm:routing.mm,tracks:routing.tracks.length,
      issues:routing.issues.length,failed:routing.failed.map(f=>[f.net,f.reason])})
    return
  }
  if(cmd==='apply'){
    const plan=json(v.plan),{digest,...body}=plan
    check(digest===sha(body)&&v.confirm===digest.slice(0,12),'校验码错误或方案已改变，请重新运行 plan')
    check(v.session&&plan.native?.session===v.session,'只能写入采集所用会话')
    const req=applyRequest(plan,Number(v.rank||'1'))
    folder()
    save(join(root,'before.json'),req.snapshot)
    console.error('已记录写前快照 '+root+'。执行期间不要切换页签或编辑。')
    let res
    try{res=api.invoke(v.session,req)}catch(e){throw Error(e.message+'。请核查当前 PCB 后再操作，超时不代表写入已停止。')}
    const receipt={...res,version:api.version,session:v.session,captureHash:sha(req.snapshot),rank:Number(v.rank||1),rules:plan.rules||{}}
    const code=sha(receipt)
    save(join(root,'receipt.json'),{...receipt,digest:code})
    check(res?.applied===true,'未确认成功，请核查收据与工程。'+JSON.stringify(res).slice(0,600))
    log({root,routeConfirm:code.slice(0,12),changed:res.changed,target:res.target,info:'位姿与焊盘回读通过。请复核并手动保存，然后执行 route。'})
    return
  }
  let plans=[]
  if(cmd==='demo'){
    for(const name of ['ne555','mcu','buck','channel','usb','mixed','array120']){
      const path=join(base,'examples',name)
      plans.push(solve(json(path+'.json'),json(path+'.rules.json'),{...opts,compare:opts.compare||!opts.fast}))
    }
  }else if(live){
    const p=solve(live.b,withObstacles(live.native.snapshot,live.custom),opts)
    p.native={...live.native,custom:live.custom}
    plans=[p]
  }else if(cmd==='solve')plans=[solve(json(v.board),v.rules?json(v.rules):{},opts)]
  else if(cmd==='plan'){
    const native=json(v.capture),rules=v.rules?json(v.rules):{}
    if(v.feedback){
      const {digest,...report}=json(v.feedback)
      check(digest===sha(report),'布线报告已被修改')
      opts.feedback=feedbackFrom(report,native,sha(native.snapshot))
    }
    const p=solve(fromRaw(native.snapshot),withObstacles(native.snapshot,rules),opts)
    p.native={...native,custom:rules}
    plans=[p]
  }else throw Error(help)
  if(!live)folder()
  save(join(root,'preview.html'),preview(plans))
  for(const [i,p] of plans.entries()){
    const digest=sha(p),best=p.candidates[0]
    save(join(root,plans.length>1?'sample-'+(i+1)+'.json':'plan.json'),{...p,digest})
    log({case:p.board.name,rank:1,moved:best.score.moved,hpwl_mm:[p.before.hpwl,best.score.hpwl],
      crossings:[p.before.crossings,best.score.crossings],issues:best.score.issues,
      ...(best.route?{trial:{links:best.route.links,probes:p.analysis?.floor?.tested??p.cooptimization.tested,
        ...Object.fromEntries(['missed','viaCount','mm','hotCount'].map(k=>[k,[p.reference.route[k],best.route[k]]])),
        exhausted:best.route.exhausted,failed:best.route.failed.map(f=>[f.net,f.reason])}}:{}),
      ...(p.analysis?.floor?{floorplan:{...p.analysis.floor,areas:best.layout.areas.length,flipped:best.layout.flipped,
        aligned:[p.reference.layout.aligned,best.layout.aligned],minGap:[p.reference.layout.minGap,best.layout.minGap],
        outside:[p.reference.layout.outside,best.layout.outside]}}:{}),
      ...(p.analysis?{electrical:{baseline:p.analysis.baseline,tested:p.analysis.tested,
        modules:p.analysis.modules.map(q=>q.name),warnings:p.analysis.warnings,
        clock:best.electrical.clock.map(t=>({name:t.name,branchMM:t.paths,skewMM:t.mismatch})),
        buck:best.electrical.buck.map(t=>({name:t.name,leadSumMM:t.leadSum})),
        decoupling:best.electrical.decoupling.map(t=>[t.name,t.source,t.supply,t.back]),
        differential:best.electrical.diff.map(t=>[t.name,t.mismatch])}}:{}),
      ...(p.native?{confirm:digest.slice(0,12)}:{})})
  }
  console.log('预览 '+join(root,'preview.html'))
}
try{main()}catch(e){console.error(e.message);process.exitCode=1}
