import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {Native,fromRaw,applyRequest,withObstacles} from '../src/native.js'
import {editor} from '../src/editor.js'
import {solve} from '../src/solver.js'
const demo=JSON.parse(readFileSync(new URL('../examples/ne555.json',import.meta.url)))
const mil=n=>n/0.0254
function fixture(){
  const records=demo.parts.map((o,i)=>({id:'p'+i,designator:o.ref,x:mil(o.x),y:mil(o.y),rotation:0,layer:1,
    primitiveLock:o.ref==='J1',primitiveId:'p'+i,source:o}))
  const comp=id=>records.find(o=>o.id===id)
  function toWorld(p,dx,dy){
    const a=p.rotation*Math.PI/180
    if(p.layer===2&&!state.ignoreMirror)dx=-dx
    return {x:p.x+mil(dx*Math.cos(a)-dy*Math.sin(a)),y:p.y+mil(dy*Math.cos(a)+dx*Math.sin(a))}
  }
  const state={doc:'doc01',calls:0,fail:0}
  const eda={
    dmt_Project:{getCurrentProjectInfo:()=>({uuid:'project1',data:[{pcb:{uuid:state.doc}}]})},
    dmt_SelectControl:{getCurrentDocumentInfo:()=>({uuid:state.doc})},
    pcb_PrimitiveComponent:{
      getAll:()=>records,get:comp,
      getAllPinsByPrimitiveId:id=>comp(id).source.pads.map(q=>({padNumber:q.pin,net:q.net,layer:comp(id).layer,...toWorld(comp(id),q.dx,q.dy)})),
      modify:(id,next)=>{
        if(++state.calls===state.fail)throw Error('测试中断')
        if(state.switchAt===state.calls)state.doc='doc02'
        Object.assign(comp(id),next);return comp(id)
      }
    },
    pcb_Primitive:{
      getPrimitivesBBox:([id])=>{
        const c=comp(id),[l,b,r,t]=c.source.box,u=toWorld(c,l,b),v=toWorld(c,r,t)
        return {minX:Math.min(u.x,v.x),minY:Math.min(u.y,v.y),maxX:Math.max(u.x,v.x),maxY:Math.max(u.y,v.y)}
      }
    },
    pcb_Drc:{check:()=>false,checkDetailed:()=>['unrouted']}
  }
  for(const k of ['Line','Polyline','Arc','Via','Pour','Region','Pad','Fill'])eda['pcb_Primitive'+k]={getAll:()=>[]}
  eda.pcb_PrimitivePolyline.getAll=()=>[{primitiveId:'boundary',layer:11,polygon:{getSource:()=>['R',0,1000,1600,1000,0,0]}}]
  return {eda,records,state}
}
async function prepare(f){
  const snapshot=await editor(f.eda,{action:'capture'})
  const p=solve(fromRaw(snapshot),withObstacles(snapshot,{}),{trials:2,steps:1000})
  p.native={snapshot,custom:{},version:'4.1.128'}
  return applyRequest(p,1)
}
test('模拟官方命令探测与 --code-file 调用，回读全部坐标、角度和焊盘',async()=>{
  const f=fixture(),r=await prepare(f),calls=[]
  const run=(_bin,args)=>{
    calls.push(args)
    const cmd=args.join(' ')
    if(cmd==='--help')return '嘉立创EDA专业版 4.1.128.build doctor doc session invoke'
    if(cmd==='doctor')return {connected:true,versionMatch:true}
    if(cmd==='invoke --help')return '--code-file --timeout --session'
    if(cmd==='doc api --help')return '--class-name'
    if(args[0]==='doc')return 'getCurrentProjectInfo getCurrentDocumentInfo getAll getAllPinsByPrimitiveId getPrimitivesBBox get modify'
    assert.equal(args[0],'invoke')
    const code=readFileSync(args[args.indexOf('--code-file')+1],'utf8')
    return new (async()=>{}).constructor('eda',code)(f.eda)
  }
  const result=await new Native('lceda-pro',run).invoke('s1',r)
  assert.ok(result.applied)
  assert.ok(result.changed>0)
  assert.equal(result.after.parts.find(x=>x.ref==='J1').x,220)
  assert.ok(calls.some(args=>args.includes('PCB_PrimitiveComponent')))
})
test('板子已变化、锁定变化时拒绝写入',async()=>{
  const f=fixture(),r=await prepare(f)
  f.records[2].primitiveLock=true
  await assert.rejects(editor(f.eda,r),/工程已变化/)
  assert.equal(f.state.calls,0)
})
test('模拟移动第 3 个器件失败，回滚前两项并回读',async()=>{
  const f=fixture(),r=await prepare(f)
  f.state.fail=3
  const receipt=await editor(f.eda,r)
  assert.equal(receipt.applied,false);assert.equal(receipt.restored,true)
  assert.deepEqual(await editor(f.eda,{action:'capture'}),r.snapshot)
})
test('切换活动页立即停止，不跨文档执行回滚',async()=>{
  const f=fixture(),r=await prepare(f)
  f.state.switchAt=1
  const res=await editor(f.eda,r)
  assert.equal(res.applied,false);assert.equal(res.restored,false);assert.equal(f.state.calls,1)
})
test('拒绝有铜线或过孔的工程，拒绝非矩形轮廓',async()=>{
  const f=fixture(),r=await prepare(f)
  f.eda.pcb_PrimitiveVia.getAll=()=>[{primitiveId:'via'}]
  assert.throws(()=>fromRaw({...r.snapshot,blockers:['Line/e1']}),/未布线/)
  const raw=await editor(f.eda,{action:'capture'})
  assert.throws(()=>fromRaw(raw),/未布线/)
  r.snapshot.outlines[0][6]=50;assert.throws(()=>fromRaw(r.snapshot),/圆角/)
  const rect={...r.snapshot,outlines:[[0,0,'L',1600,0,1600,1000,0,1000,0,0]]}
  assert.deepEqual(fromRaw(rect).bounds,[0,0,40.64,25.4])
})
test('不连接编辑器、版本不匹配、旧客户端均不调用写入方法',()=>{
  for(const v of [{connected:false},{connected:true,versionMatch:false},{old:true}]){
    const cli=new Native('lceda-pro',(_,args)=>{
      if(args[0]==='--help')return 'doctor doc session invoke '+(v.old?'4.1.70':'4.1.128')
      assert.equal(args[0],'doctor')
      return v
    })
    assert.throws(()=>cli.invoke('s1',{action:'apply'}),/升级|匹配/)
  }
})
test('DRC 未通过时返回详细项',async()=>{
  const res=await editor(fixture().eda,{action:'drc'})
  assert.equal(res.pass,false);assert.deepEqual(res.details,['unrouted'])
})
test('完整 CLI 流程，使用隔离的假 lceda-pro 子进程',{skip:process.platform==='win32'},()=>{
  const dir=mkdtempSync(join(tmpdir(),'jlc-layout-test-'))
  try{
    const bin=join(dir,'lceda-pro.mjs')
    const source=`#!/usr/bin/env node
import fs from 'node:fs'
const demo=${JSON.stringify(demo)}
const mil=${mil.toString()}
${fixture.toString()}
const args=process.argv.slice(2)
const f=fixture()
function ok(value){console.log(JSON.stringify({ok:true,value}))}
if(args.includes('--help'))console.log('lceda-pro 4.1.128.build doc doctor session invoke --class-name --session --code-file --timeout')
else if(args[0]==='doctor')ok({connected:true,versionMatch:true,bridgeVersion:'4.1.128'})
else if(args[0]==='session')ok([{sessionId:'s1'}])
else if(args[0]==='doc')ok('getCurrentProjectInfo getCurrentDocumentInfo getAll getAllPinsByPrimitiveId getPrimitivesBBox get modify check checkDetailed startAutoRouting getAutoJobStatus getAutoJobLog setTimeoutTimer')
else if(args[0]==='invoke'){
 if(fs.existsSync('records.json'))JSON.parse(fs.readFileSync('records.json','utf8')).forEach((p,i)=>Object.assign(f.records[i],p))
 f.eda.pcb_Document={
   startAutoRouting:()=>{fs.writeFileSync('job-started','1',{flag:'wx'});return {jobId:'j1'}},
   getAutoJobStatus:jobId=>({jobId,state:'completed',partial:false,progress:100}),getAutoJobLog:()=>({logs:[]})
 }
 if(fs.existsSync('job-started'))f.eda.pcb_PrimitiveVia.getAll=()=>[{primitiveId:'v1',net:'VBUS5V'}]
 const fn=new (async()=>{}).constructor('eda',fs.readFileSync(args[args.indexOf('--code-file')+1],'utf8'))
 const value=await fn(f.eda)
 if(value.applied)fs.writeFileSync('records.json',JSON.stringify(f.records))
 if(value.parts && f.state.calls)throw Error('capture unexpectedly wrote')
 ok(value)
}else process.exit(2)
`
    writeFileSync(bin,source,{mode:0o700})
    function launch(args,status=0){
      const p=spawnSync(process.execPath,[fileURLToPath(new URL('../cli.js',import.meta.url)),...args],{cwd:dir,encoding:'utf8',env:{...process.env,LCEDA_BIN:bin}})
      assert.equal(p.status,status,p.stderr||p.stdout)
      return p.stdout
    }
    launch(['sessions'])
    launch(['live','--session','s1','--out','local'])
    const p=JSON.parse(readFileSync(join(dir,'local/plan.json')))
    assert.ok(p.candidates[0].score.moved>0)
    const apply=['apply','--session','s1','--plan','local/plan.json','--rank','1','--out','commit','--confirm']
    launch([...apply,'wrong'],1)
    launch([...apply,p.digest.slice(0,12)])
    const receipt=JSON.parse(readFileSync(join(dir,'commit/receipt.json')))
    assert.equal(receipt.changed,p.candidates[0].score.moved)
    const route=['route','--session','s1','--receipt','commit/receipt.json','--out','routed','--confirm']
    launch([...route,p.digest.slice(0,12)],1)
    launch([...route,receipt.digest.slice(0,12)])
    launch(['status','--job','routed/job.json','--session','s1','--wait','--out','result'],2)
    const report=JSON.parse(readFileSync(join(dir,'result/report.json')))
    assert.equal(report.measurements.viaCount,1);assert.equal(report.drc.pass,false)
    launch(['plan','--capture','local/capture.json','--rules','local/rules.json','--feedback','result/report.json','--probes','2','--out','refined'])
    const refined=JSON.parse(readFileSync(join(dir,'refined/plan.json')))
    assert.deepEqual(refined.cooptimization.feedback,{VBUS5V:1.2})
    launch(['drc','--session','s1'],2)
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('启动自动布线要求同一未布线快照，拒绝过期收据和已布线板',async()=>{
  const {eda,records}=fixture()
  let calls=0
  eda.pcb_Document={startAutoRouting:options=>{assert.deepEqual(options,{optimization:2});calls++;return {jobId:'x'}}}
  const snapshot=await editor(eda,{action:'capture'})
  const req={action:'route',snapshot}
  records[0].x++
  await assert.rejects(editor(eda,req),/收据/);records[0].x--
  assert.equal(calls,0)
  const result=await editor(eda,req)
  assert.equal(result.jobId,'x');assert.equal(calls,1)
  eda.pcb_PrimitiveVia.getAll=()=>[{primitiveId:'v1',net:'N'}]
  await assert.rejects(editor(eda,req),/已有铜/)
  assert.equal(calls,1)
})
test('模拟官方轮询，按网络汇总直线与过孔，单独列出未计入的圆弧',async()=>{
  const {eda}=fixture(),snapshot=await editor(eda,{action:'capture'})
  let polls=0
  eda.pcb_Document={getAutoJobStatus:jobId=>({jobId,state:++polls===1?'running':'completed',partial:false}),
    getAutoJobLog:()=>({logs:['ok']})}
  eda.sys_Timer={setTimeoutTimer:(id,ms,done)=>{done();return true}}
  eda.pcb_PrimitiveLine.getAll=()=>[{primitiveId:'x',layer:1,net:'GND',startX:0,startY:0,endX:30,endY:40},
    {primitiveId:'y',layer:3,net:'silk',startX:0,startY:0,endX:30,endY:40}]
  eda.pcb_PrimitiveArc.getAll=()=>[{primitiveId:'a',layer:2,net:'GND'}]
  eda.pcb_PrimitiveVia.getAll=()=>[{primitiveId:'v',net:'GND'}]
  const r=await editor(eda,{action:'status',snapshot,jobId:'x',wait:true})
  assert.equal(polls,2);assert.deepEqual(r.drc,{pass:false,details:['unrouted']})
  assert.deepEqual(r.measurements,{nets:[{name:'GND',lines:1,lineMM:1.27,vias:1}],straightMM:1.27,viaCount:1,arcsExcluded:1,polylinesExcluded:0})
})
test('失败、取消、部分完成、错误任务和活动页变化不能生成有效反馈',async()=>{
  const {eda,state,records}=fixture(),snapshot=await editor(eda,{action:'capture'})
  const req={action:'status',snapshot,jobId:'x'}
  eda.pcb_Drc.check=()=>assert.fail('未完成不能调用 DRC')
  for(const stage of ['queued','running','canceled','failed','completed']){
    eda.pcb_Document={getAutoJobStatus:jobId=>({jobId,state:stage,partial:true}),getAutoJobLog:()=>({logs:[]})}
    const res=await editor(eda,req)
    assert.equal(res.measurements,undefined);assert.equal(res.drc,undefined)
  }
  eda.pcb_Document.getAutoJobStatus=()=>({jobId:'another',state:'completed',partial:false})
  await assert.rejects(editor(eda,req),/任务/)
  eda.pcb_Document.getAutoJobStatus=jobId=>({jobId,state:'completed',partial:false})
  records[0].x++
  await assert.rejects(editor(eda,req),/发生变化/)
  state.doc='doc02'
  await assert.rejects(editor(eda,req),/文档/)
})

test('模拟 CLI 翻面，验证焊盘镜像、网络和目标层，镜像不符时还原',async()=>{
  for(const ignoreMirror of [false,true]){
    const f=fixture(),p=f.records.find(p=>p.designator==='R1')
    p.rotation=90
    f.state.ignoreMirror=ignoreMirror
    const snapshot=await editor(f.eda,{action:'capture'})
    const res=await editor(f.eda,{action:'apply',snapshot,operations:[
      {id:p.id,ref:'R1',layer:2,to:[p.x,p.y,0]}
    ]})
    if(ignoreMirror){
      assert.equal(res.applied,false)
      assert.match(res.error,/焊盘/)
      assert.equal(res.restored,true)
      assert.deepEqual(await editor(f.eda,{action:'capture'}),snapshot)
    }else{
      assert.equal(res.applied,true)
      assert.equal(p.layer,2)
      assert.ok(res.after.parts.find(t=>t.id===p.id).pads.every(q=>q.layer===2))
    }
  }
})
