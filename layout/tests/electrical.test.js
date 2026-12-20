import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {model,audit,round} from '../src/model.js'
import {assign,detect,label} from '../src/circuits.js'
import {measure,area,branches} from '../src/electrical.js'
import {jointSolve} from '../src/coroute.js'
import {smartSolve} from '../src/smart.js'
import {preview} from '../src/preview.js'
const read=n=>JSON.parse(readFileSync(new URL('../examples/'+n+'.json',import.meta.url),'utf8'))
const cases=new Map()
function scenario(name){
  if(!cases.has(name)){
    const b=read(name),r=read(name+'.rules'),p=smartSolve(b,r)
    cases.set(name,{p,b,r,m:model(b,r),best:p.candidates[0],ref:p.reference})
  }
  return cases.get(name)
}
test('矩形匹配优于逐行最近配对，平局稳定且同一电容不复用',()=>{
  assert.deepEqual(assign([[1,2,20],[1.1,10,20]]),[1,0])
  assert.deepEqual(assign([[1,1],[1,1]]),[0,1])
  assert.deepEqual(assign([]),[])
  assert.throws(()=>assign([[2],[3]]),/矩阵/)
})
test('无手动指定时覆盖三个供电脚，电容极性从网络识别，排除不同电源和不同地',()=>{
  const b=read('usb'),d=detect(model(b))
  assert.equal(d.caps.length,3)
  assert.equal(new Set(d.caps.map(c=>c.positive.ref)).size,3)
  assert.equal(new Set(d.caps.map(c=>label(c.pin))).size,3)
  assert.ok(d.caps.every(c=>c.positive.net===c.pin.net&&c.negative.net===c.g.net))
  b.parts.find(p=>p.ref==='C2').pads[0].net='AGND'
  assert.equal(detect(model(b)).caps.length,2)
  assert.equal(detect(model(b,{electrical:{powerPins:['U1.1']}})).caps.length,1)
})
test('指定配对优先，电容负载、模拟滤波和多余储能候选不冒充去耦',()=>{
  const d=detect(model(read('mcu'),read('mcu.rules')))
  assert.deepEqual(d.caps.map(c=>[label(c.pin),label(c.positive),c.source]),
    [['U1.1','C1.1','指定'],['U1.9','C2.2','指定'],['U2.3','C3.1','指定']])
  assert.ok(d.warnings.some(w=>w.startsWith('C8')))
  assert.deepEqual(d.clocks[0].arms.map(a=>a.loads[0].ref),['C4','C5'])
  for(const type of ['clock','analog','decap','serial','bus'])assert.ok(d.modules.some(x=>x.kind===type))
  const bad=read('mcu');bad.parts.find(x=>x.ref==='Y1').pads[1].net='3V3'
  assert.equal(detect(model(bad)).clocks.length,0)
})
test('Buck 需要电感、开关网、输入与输出旁路，凸包不使用会相消的自交多边形',()=>{
  const b=read('buck')
  assert.equal(detect(model(b,read('buck.rules'))).bucks.length,1)
  assert.equal(detect(model(b,{electrical:{ignore:['C2']}})).bucks.length,0)
  assert.equal(area([[0,0],[2,2],[0,2],[2,0]]),4)
  assert.equal(area([[0,0],[2,0],[3,0],[5,0]]),0)
})
test('USB 点对点网络才成对，分支、错拼、未知脚位和错误预算被拒绝',()=>{
  const b=read('usb')
  assert.equal(detect(model(b)).diffs.length,1)
  for(const electrical of [{extraVias:-1},{probes:300},{powerPins:['U1.8']},{ignore:['J88']},
    {rails:['VDD2']},{ground:['VSS']},{grounds:['VDD']},{differential:[['VDD','GND']]}])
    assert.throws(()=>detect(model(b,{electrical})))
  b.parts.find(p=>p.ref==='C4').pads[1].net='USB_DP'
  assert.equal(detect(model(b)).diffs.length,0)
  assert.throws(()=>detect(model(b,{electrical:{differential:[['USB_DP','USB_DM']]}})),/点对点/)
})
test('从折线重建主路径，排除支路并拒绝失败网络的伪零长度',()=>{
  const {p,m,best}=scenario('mcu'),d=detect(m,p.reference.poses)
  const arm=d.clocks[0].arms[0]
  const route=best.route,path=branches(m,best.poses,route)(arm.pin,arm.pad)
  assert.equal(path,best.electrical.clock[0].paths[0])
  assert.ok(path>0&&path<route.stats.find(n=>n.name===arm.pad.net).mm)
  assert.equal(branches(m,best.poses,{...route,failed:[{net:arm.pin.net}]})(arm.pin,arm.pad),null)
})
for(const name of ['mcu','buck','usb'])test(name+' · v0.2 基线对照、约束、关键指标和保留少过孔方案',()=>{
  const {p,b,r,m,best,ref}=scenario(name)
  const baseline=jointSolve(b,r).candidates[0]
  assert.deepEqual(ref.poses,baseline.poses);assert.deepEqual(ref.route,baseline.route)
  assert.equal(best.route.missed,0);assert.ok(best.smartCost<=ref.smartCost)
  assert.ok(best.electrical.cost<ref.electrical.cost)
  const d=detect(m,ref.poses)
  for(const c of p.candidates){
    assert.deepEqual(audit(m,c.poses),[])
    assert.deepEqual(measure(m,c.poses,d,c.route),c.electrical)
    assert.ok(c.route.viaCount<=ref.route.viaCount+p.analysis.extraVias)
    assert.ok(c.route.mm<=ref.route.mm*1.05+.000001)
    for(const part of m.parts)if(part.fixed)assert.deepEqual(c.poses[part.i],m.initial[part.i])
  }
  if(best.route.viaCount>ref.route.viaCount)assert.ok(p.candidates.some(c=>c.route.viaCount<=ref.route.viaCount))
  if(name==='mcu'){
    assert.ok(best.electrical.clock[0].mismatch<p.analysis.control.electrical.clock[0].mismatch)
    assert.ok(Math.max(...best.electrical.clock[0].paths)<Math.max(...ref.electrical.clock[0].paths))
  }
  if(name==='buck'){
    assert.ok(best.electrical.buck[0].leadSum<ref.electrical.buck[0].leadSum)
    assert.equal(round(best.electrical.buck[0].legs.reduce((a,b)=>a+b)),best.electrical.buck[0].leadSum)
  }
  if(name==='usb')assert.ok(best.electrical.decoupling.every(t=>t.source==='推断'&&t.supply<2))
})
test('关闭额外过孔、禁用电气微调、兼容旧版，输入不变且结果可重复',()=>{
  const b=read('usb'),original=structuredClone(b),r={electrical:{extraVias:0}},opt={trials:2,steps:1000,probes:2,electricalProbes:8}
  const p=smartSolve(b,r,opt)
  assert.deepEqual(p,smartSolve(b,r,opt));assert.deepEqual(b,original)
  assert.ok(p.candidates[0].route.viaCount<=p.reference.route.viaCount)
  assert.deepEqual(smartSolve(b,r,{...opt,legacy:true}),jointSolve(b,r,opt))
  const q=smartSolve(b,r,{...opt,electricalProbes:0})
  assert.deepEqual(q.candidates[0].poses,q.reference.poses)
  assert.equal(q.analysis.tested,0)
})
test('交互预览按模块高亮、切换对照和案例，动态文本安全转义',()=>{
  const plans=['mcu','buck','usb'].map(n=>structuredClone(scenario(n).p))
  plans[0].analysis.modules[0].name='</script><script>throw 0</script>'
  const page=preview(plans)
  assert.equal(page.split('<script>').length,2)
  const dom={},get=id=>dom[id]??={checked:id!=='links',replaceChildren(...c){this.children=c}}
  const document={getElementById:get,createElement:()=>({setAttribute(){}}),querySelectorAll:()=>[]}
  vm.runInNewContext(page.split('<script>')[1].split('</script>')[0],{document,Option:class{}},{timeout:2500})
  for(const [i,plan] of plans.entries()){
    get('case').onchange({target:{value:i}})
    assert.match(get('label').textContent,/v0.2/)
    for(const button of get('modules').children){
      button.onclick()
      for(const id of ['a','b','electable'])assert.doesNotMatch(get(id).innerHTML,/NaN|undefined|Infinity/)
    }
    const j=plan.analysis.modules.findIndex(x=>['clock','diff','buck'].includes(x.kind))
    get('modules').children[j+1].onclick()
    assert.match(get('electable').innerHTML,/仅改顺序/)
    if(i===1)assert.match(get('b').innerHTML,/<polygon/)
    get('base').checked=false;get('base').onchange()
    assert.equal(get('label').textContent,'原始布局')
    get('base').checked=true;get('base').onchange();get('clear').onclick()
  }
})
