import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {Native,applyRequest} from '../../layout/src/native.js'
import {main} from '../cli.mjs'
import {bridge} from '../host.mjs'
import {compile,validateBom,seal,open,comparePins,readEnet,matchCatalog,reviewText} from '../selection.mjs'
import {picture} from '../preview.mjs'
import {arrange} from '../arrange.mjs'
const parse=f=>JSON.parse(readFileSync(f,'utf8'))
const example=k=>parse(new URL('../examples/'+k+'.json',import.meta.url))
const readBom=()=>{
  const b=example('bom')
  delete b.fixture
  b.parts.forEach((p,i)=>{p.lcsc='C'+(100+i)})
  return b
}
const plan=()=>{const bom=readBom();return {bom,sheet:compile(bom,example('circuit'))}}
test('拒绝模拟器件、重复位号、尚未选定、错误定额和引脚',()=>{
  assert.throws(()=>validateBom(example('bom')),/示例/)
  for(const edit of [b=>b.parts[1].ref='J1',b=>b.parts[0].mpn='待定',b=>b.parts[0].checks[0].actual=3,
    b=>b.parts[0].pins=['1','1'],b=>b.parts[0].checks=[],b=>b.parts[0].datasheet='',b=>b.parts[1].lcsc=b.parts[0].lcsc]){
    const b=readBom();edit(b);assert.throws(()=>validateBom(b))
  }
})
test('相似型号不可替代，匹配不唯一、封装变更、无符号都停止',()=>{
  const p=readBom().parts[0],d={...p,symbol:{uuid:'a',libraryUuid:'b'},footprint:{uuid:'c',libraryUuid:'b'}}
  assert.equal(matchCatalog([p],[{...d,uuid:'alt'},d])[0].uuid,p.uuid)
  for(const arr of [[d,d],[{...d,mpn:p.mpn+'-1'}],[{...d,package:'0603'}],[{...d,symbol:{}}],[{...d,multi:true}]])
    assert.throws(()=>matchCatalog([p],arr))
})
test('位号覆盖、单端网、重排、漏引脚与区域边界',()=>{
  for(const fn of [c=>delete c.pins.R1['2'],c=>c.pins.C1['2']='FLOAT',c=>c.modules[1].rows[0][0]='J1',
    c=>c.limit=[100,100],c=>c.rotate={R1:1},c=>c.modules[0].refs=['J1']]){
    const c=example('circuit');fn(c);assert.throws(()=>compile(readBom(),c))
  }
  const c=example('circuit')
  c.modules[1]={name:'指示',refs:['R1','D1'],inputs:['R1']}
  const sheet=compile(readBom(),c)
  assert.ok(sheet.items.find(p=>p.ref==='R1').x<sheet.items.find(p=>p.ref==='D1').x)
  assert.deepEqual(arrange({refs:['A','B','C','D'],inputs:['A']},
    {A:{1:'X'},B:{1:'X',2:'Y'},C:{1:'Y'},D:{1:'VCC'}}),[['A','B','C'],['D',null,null]])
})
test('校验码绑定阶段、输入和确认内容，CSV 防止公式求值',()=>{
  const p=plan(),a=seal('selection',p)
  assert.throws(()=>open(a,'selection',''))
  assert.throws(()=>open(a,'verified'))
  assert.equal(open(a,'selection',a.digest.slice(0,12)),p)
  p.bom.parts[0].reason='=A1'
  const bindings=p.bom.parts.map(()=>({symbol:{uuid:'a'},footprint:{uuid:'b'}}))
  assert.ok(reviewText(p.bom,bindings).csv.includes("'=A1"))
  assert.throws(()=>open(a,'selection'))
})
test('示意图可复现，模块内正交连线、跨区同名网络、转义外部输入',()=>{
  const p=plan();p.bom.fixture=true
  const out=picture(p)
  assert.equal(out.warning,'')
  assert.equal(out.svg,readFileSync(new URL('../examples/schematic.svg',import.meta.url),'utf8'))
  assert.equal(out.wires.filter(w=>w.stub).length,2)
  for(const {path} of out.wires)for(let i=1;i<path.length;i++)assert.ok(path[i-1][0]===path[i][0]||path[i-1][1]===path[i][1])
  p.bom.title='<script>x</script>'
  assert.doesNotMatch(picture(p).svg,/<script>/)
})
test('独立比较专业版网表和 PCB 焊盘，拒绝漏脚、错网、重复和封装不符',()=>{
  const map={R1:{1:'VCC',2:null}},sel=[{ref:'R1',uuid:'d',symbol:{uuid:'s'},footprint:{uuid:'f'}}]
  const enet={components:{one:{props:{Designator:'R1',Device:'d',Symbol:'s',Footprint:'f'},
    pinInfoMap:{a:{number:'1',net:'VCC'},b:{number:'2',net:''}}}}}
  const parts=readEnet(enet,sel)
  assert.equal(comparePins(map,parts,'SCH').pins,2)
  for(const pads of [[{pin:'1',net:'GND'}],[...parts[0].pads,{pin:'1',net:'VCC'}],[]])
    assert.throws(()=>comparePins(map,[{ref:'R1',pads}],'PCB'))
  enet.components.one.props.Footprint='other'
  assert.throws(()=>readEnet(enet,sel),/Footprint/)
})
function harness(t){
  const dir=mkdtempSync(join(tmpdir(),'jlc-flow-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const f=k=>join(dir,k)
  const write=(k,v)=>writeFileSync(f(k),JSON.stringify(v))
  const load=()=>parse(f('state'))
  function change(fn){const s=load();fn(s);write('state',s)}
  const bom=readBom()
  write('bom',bom);write('circuit',example('circuit'))
  write('state',{bom,active:'sheet',wires:[],schematic:[],pcb:[],imports:0})
  const methods=Object.values(['search','review','draw','check','transfer','handoff'].map(a=>bridge(a).methods)).flatMap(m=>Object.values(m).flat())
  const cli=new Native('mock',(_,argv)=>{
    if(argv.includes('--help'))return 'lceda-pro 4.1.128 doc doctor session invoke --code-file --session --timeout --class-name'
    if(argv[0]==='doctor')return {connected:true,versionMatch:true}
    if(argv[0]==='doc')return methods
    const r=spawnSync(process.execPath,[fileURLToPath(new URL('mock.mjs',import.meta.url)),'--fixture',f('state'),
      argv[argv.indexOf('--code-file')+1]],{encoding:'utf8',timeout:10000})
    if(r.status!==0)throw Error(r.stderr||'模拟客户端异常')
    return JSON.parse(r.stdout)
  })
  function call(action,output,options={}){
    const argv=[action,'--out',f(output),'--session','test']
    for(const [k,v] of Object.entries(options))argv.push('--'+k,v)
    return main(argv,cli)
  }
  const prepare=()=>{
    const a=call('review','sel',{bom:f('bom')})
    const b=call('plan','plan',{review:f('sel/review.json'),confirm:a.selectionConfirm,circuit:f('circuit')})
    return {plan:f('plan/schematic.json'),confirm:b.drawConfirm}
  }
  return {load,call,f,change,prepare}
}
test('模拟 CLI 完成检索、选型、绘图、ERC、导入和布局，兼容 v0.4 写回格式',t=>{
  const {call,f,prepare,load}=harness(t)
  assert.equal(call('search','hits',{key:'P2'}).results.length,2)
  const draw=prepare()
  assert.throws(()=>call('draw','denied',{...draw,confirm:'123'}),/校验码/)
  assert.equal(load().schematic.length,0)
  const r=call('draw','draw',draw)
  assert.equal(r.erc,true);assert.equal(r.summary.pins,12)
  assert.throws(()=>call('draw','repeat',draw),/空白/)
  const v=call('check','checked',{plan:draw.plan})
  const verified=f('checked/verified.json')
  const transfer=call('transfer','transfer',{verified,confirm:v.transferConfirm})
  assert.equal(transfer.summary.parts,6);assert.equal(load().imports,1)
  const out=call('handoff','out',{verified})
  assert.equal(out.unconnected,0)
  const {digest,...body}=parse(f('out/plan.json'))
  assert.equal(createHash('sha256').update(JSON.stringify(body)).digest('hex'),digest)
  assert.deepEqual(body.rules.floorplan.blocks['02 状态指示'],['R1','D1'])
  assert.equal(applyRequest(body,1).action,'apply')
  assert.ok(existsSync(f('out/preview.html')))
})
test('转板前重新查验，拒绝过期选型、严检警告、错网、重叠和非空 PCB',t=>{
  const {call,f,prepare,load,change}=harness(t)
  const opts=prepare()
  change(s=>{s.bom.parts[1].package='wrong'})
  assert.throws(()=>call('draw','bad-footprint',opts),/package/)
  assert.equal(load().schematic.length,0)
  change(s=>{s.bom=readBom()})
  const info=call('draw','draw',opts)
  const trans=k=>call('transfer',k,{verified:f('draw/verified.json'),confirm:info.transferConfirm})
  change(s=>{s.failed=true})
  assert.throws(()=>trans('erc'),/严格检查/)
  change(s=>{s.failed=false;s.overlap=true})
  assert.throws(()=>trans('overlap'),/重叠/)
  const wire=load().wires[0]
  change(s=>{s.overlap=false;s.wires[0].net='WRONG'})
  assert.throws(()=>trans('wrong'),/网表/)
  change(s=>{s.wires[0]=wire})
  trans('ok')
  change(s=>{s.active='sheet'})
  assert.throws(()=>trans('existing'),/拒绝自动导入/)
  assert.equal(load().imports,1)
  change(s=>{s.pcb[1].pads[0].net='wrong'})
  assert.throws(()=>call('handoff','failed',{verified:f('draw/verified.json')}),/焊盘/)
  assert.ok(!existsSync(f('failed/plan.json')))
})
test('工作页变化时立刻停止，保留错误记录且不发转板凭据',t=>{
  const {call,f,prepare,load,change}=harness(t)
  const draw=prepare()
  change(s=>{s.switch=true})
  assert.throws(()=>call('draw','interrupted',draw),/切换/)
  assert.equal(load().schematic.length,1)
  assert.ok(existsSync(f('interrupted/failure.txt')))
  assert.ok(!existsSync(f('interrupted/verified.json')))
})

import {shortlist} from '../shortlist.mjs'
test('同一位号统一门槛，明确选中的达标候选才能写入 BOM',()=>{
  const spec=example('options'),pos=spec.positions[0]
  const r=shortlist(spec)
  assert.equal(r.bom.parts[0].lcsc,'DEMO-2')
  assert.match(r.rows[0].problems[0],/6.3V/)
  pos.selected='DEMO-LOW'
  assert.equal(shortlist(spec).bom,null)
  delete pos.selected
  assert.deepEqual(shortlist(spec).pending,['C1'])
  pos.selected='DEMO-2'
  pos.choices[1].package='C0402'
  assert.equal(shortlist(spec).bom,null)
  pos.choices[1].package='C0603'
  delete pos.choices[1].ratings
  assert.equal(shortlist(spec).bom,null)
})
