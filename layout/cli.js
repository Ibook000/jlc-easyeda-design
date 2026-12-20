#!/usr/bin/env node
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {createHash} from 'node:crypto'
import {check} from './src/model.js'
import {feedbackFrom} from './src/coroute.js'
import {floorSolve as solve} from './src/global.js'
import {preview} from './src/preview.js'
import {Native,fromRaw,withObstacles,applyRequest} from './src/native.js'

const base=fileURLToPath(new URL('.',import.meta.url))
const json=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const save=(p,v)=>writeFileSync(p,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n',{flag:'wx'})
const sha=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex')
const log=v=>console.log(JSON.stringify(v,null,2))
const help='JLC Layout Lab · Node 20+\n'+
'  node cli.js demo [--out 目录]\n'+
'  node cli.js solve --board examples/ne555.json --rules examples/ne555.rules.json [--out 新目录]\n'+
'  node cli.js doctor | sessions\n'+
'  node cli.js live --session ID [--rules rules.json] --out 新目录\n'+
'  node cli.js capture --session ID --out 新目录\n'+
'  node cli.js plan --capture 目录/capture.json [--rules rules.json] --out 新目录\n'+
'  node cli.js apply --plan 目录/plan.json --session ID --rank 1 --confirm 预览校验码\n'+
'  node cli.js route --receipt 目录/receipt.json --session ID --confirm 布线校验码 [--out 目录]\n'+
'  node cli.js status --job 目录/job.json --session ID [--wait] [--out 目录]\n'+
'  node cli.js plan --capture 原始目录/capture.json --feedback 目录/report.json --out 新目录\n'+
'  node cli.js drc --session ID\n'+
'  默认启用全局分区。--fast 仅用分区搜索，--compare 强制计算 v0.3 对照。--v03 只运行对照算法。\n  默认启用双层试布线和电气优化。--electrical-probes 96 调节电气微调预算。--legacy 使用 v0.2。可用 --placement-only 跳过，--probes 90 设置试布线微调预算。\n  搜索参数 --seed 73 --trials 5 --steps 10000。指定可执行文件 --bin 路径或 LCEDA_BIN。'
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
    check(receipt.applied===true&&receipt.after&&digest===sha(receipt)&&v.confirm===digest.slice(0,12),'请提供成功的写回收据和 routeConfirm 二次校验码')
    check(v.session&&v.session===receipt.session,'布线会话不匹配')
    const {session,version,captureHash,after:snapshot}=receipt
    folder()
    let result
    try{result=api.invoke(session,{action:'route',version,snapshot})}
    catch(e){throw Error(e.message+'。若任务已启动，请先检查编辑器，勿重复提交。')}
    const job={...result,session,version,captureHash,snapshot}
    save(join(root,'job.json'),{...job,digest:sha(job)})
    log({root,jobId:job.jobId,info:'官方布线任务已提交。保持页签不变，运行 status 查询结果，勿重复启动。'})
    return
  }
  if(cmd==='status'){
    const {digest,...job}=json(v.job)
    check(sha(job)===digest&&job.session===v.session&&job.jobId,'任务文件或会话不匹配')
    const {session,version,captureHash,snapshot,jobId}=job
    const res=api.invoke(session,{action:'status',version,snapshot,jobId,wait:!!v.wait})
    const report={...res,session,version,captureHash}
    folder()
    save(join(root,'report.json'),{...report,digest:sha(report)})
    log({root,jobId,state:res.state,progress:res.progress,partial:res.partial,error:res.error,
      drc:res.drc?.pass,measurements:res.measurements,
      info:['queued','running'].includes(res.state)?'任务未结束，请再次运行 status 并使用新的输出目录':'请查看 report.json 和画布，按需手动保存。'})
    if(['failed','canceled'].includes(res.state)||res.state==='completed'&&(res.partial!==false||res.drc?.pass!==true))process.exitCode=2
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
    const receipt={...res,version:api.version,session:v.session,captureHash:sha(req.snapshot),rank:Number(v.rank||1)}
    const code=sha(receipt)
    save(join(root,'receipt.json'),{...receipt,digest:code})
    check(res?.applied===true,'未确认成功，请核查收据与工程。'+JSON.stringify(res).slice(0,600))
    log({root,routeConfirm:code.slice(0,12),changed:res.changed,target:res.target,info:'位姿与焊盘回读通过。请复核并手动保存，运行官方 DRC。'})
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
