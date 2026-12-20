import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {model,pinAt,audit} from '../src/model.js'
import {solve} from '../src/solver.js'
import {jointSolve,feedbackFrom} from '../src/coroute.js'
import {trialRoute} from '../src/router.js'
import {preview} from '../src/preview.js'
const read=n=>JSON.parse(readFileSync(new URL('../examples/'+n+'.json',import.meta.url),'utf8'))
const channel=()=>[read('channel'),read('channel.rules')]
// Independent geometry check. Expand compressed runs, trace each net, and verify all
// snapped terminals are connected on the correct layers without sharing foreign cells.
function verify(m,c){
  const r=c.route,h=r.pitch,owners=new Map(),nets=new Map(),diagonal=new Map()
  const node=(n,l,x,y)=>{
    const k=[l,x,y].join()
    assert.equal(owners.get(k)??n,n,'异网共享网格节点 '+k)
    owners.set(k,n)
    if(!nets.has(n))nets.set(n,new Map())
    if(!nets.get(n).has(k))nets.get(n).set(k,new Set())
    return k
  }
  const join=(n,a,b)=>{nets.get(n).get(a).add(b);nets.get(n).get(b).add(a)}
  const snap=pt=>pt.map((v,j)=>Math.round((v-m.bounds[j])/h))
  let length=0
  for(const {net:n,layer:l,points:t} of r.runs){
    for(let j=1;j<t.length;j++){
      let [x,y]=snap(t[j-1]),[u,v]=snap(t[j])
      const dx=Math.sign(u-x),dy=Math.sign(v-y)
      assert.ok(!dx||!dy||Math.abs(u-x)===Math.abs(v-y))
      length+=h*Math.hypot(u-x,v-y)
      for(;x!==u||y!==v;x+=dx,y+=dy){
        const a=node(n,l,x,y),b=node(n,l,x+dx,y+dy)
        const wx=m.bounds[0]+x*h,wy=m.bounds[1]+y*h
        for(const [x0,y0,x1,y1] of m.r.keepouts)assert.ok(wx<x0||wx>x1||wy<y0||wy>y1)
        join(n,a,b)
        if(dx&&dy){
          const key=[l,2*x+dx,2*y+dy].join()
          assert.equal(diagonal.get(key)??n,n,'异网斜线相交');diagonal.set(key,n)
        }
      }
    }
  }
  assert.ok(Math.abs(length-r.mm)<.0001)
  for(const {net:n,at} of r.vias)join(n,node(n,1,...snap(at)),node(n,2,...snap(at)))
  for(const {name:n} of r.stats){
    const terminals=[]
    for(const p of m.parts)for(const q of p.links.filter(z=>z.net===n)){
      const at=snap(pinAt(m,c.poses,q)),l=c.poses[p.i].layer??p.pads[q.k].layer??(p.tht?12:p.layer)
      if(l===12)join(n,node(n,1,...at),node(n,2,...at))
      terminals.push(node(n,l===12?1:l,...at))
    }
    const visited=new Set([terminals[0]])
    for(const k of visited)for(const nxt of nets.get(n).get(k))visited.add(nxt)
    assert.ok(terminals.every(k=>visited.has(k)),'缺失实际路径 '+n)
  }
}
for(const n of ['channel','mcu','buck','ne555'])test(n+' · 同种子重放基线并独立检查路径连通性、异网相交和局部约束',()=>{
  const b=read(n),r=read(n+'.rules'),m=model(b,r),p=jointSolve(b,r),best=p.candidates[0]
  const original=solve(b,r).candidates[0]
  assert.deepEqual(p.reference.poses,original.poses)
  assert.deepEqual(p.reference.route,trialRoute(m,original.poses))
  assert.equal(best.route.missed,0)
  if(!p.reference.route.missed)assert.ok(best.jointCost<=p.reference.jointCost)
  for(const c of p.candidates){
    assert.deepEqual(audit(m,c.poses),[])
    if(!c.route.missed)verify(m,c)
  }
  if(n==='channel'){
    assert.equal(p.reference.route.failed[0].net,'SIG4')
    assert.equal(p.reference.route.missed,1)
    assert.ok(p.cooptimization.history.length)
    assert.ok(best.score.hpwl>original.score.hpwl,'必须能接受增大 HPWL 以布通')
  }
  if(n==='mcu')assert.ok(best.route.viaCount<p.reference.route.viaCount)
})
test('阻断与预算耗尽分别报告，不把未完成的连接算作布通',()=>{
  const [b,r]=channel()
  b.parts=b.parts.slice(0,2)
  const m=model(b,{keepouts:[[7,0,9,10]]})
  const wall=trialRoute(m,m.initial)
  assert.equal(wall.missed,4)
  assert.ok(wall.failed.every(f=>f.reason==='blocked'))
  const budget=trialRoute(model(b,{routing:{budget:1}}),m.initial)
  assert.equal(budget.expanded,1)
  assert.ok(budget.exhausted&&budget.failed.every(f=>f.reason==='budget'))
  for(const routing of [{pitch:0},{probes:1.2},{viaCost:-1},{typo:10}])
    assert.throws(()=>trialRoute(model(b,{routing}),m.initial),/试布线|整数/)
})
test('异层端点使用过孔，通孔焊盘可以直接换层，空网络焊盘占位',()=>{
  const [b]=channel()
  b.parts=b.parts.slice(0,2)
  for(const p of b.parts)p.pads=p.pads.slice(0,1)
  b.parts[1].layer=2
  const route=()=>{const m=model(b);return trialRoute(m,m.initial)}
  assert.equal(route().viaCount,1)
  b.parts[0].tht=true
  assert.equal(route().viaCount,0);assert.equal(route().missed,0)
  b.parts[1].pads.push({...b.parts[1].pads[0],net:''})
  assert.equal(route().failed[0].reason,'pad')
})
test('可复现，不变更原始输入，支持仅布局和关闭探测',()=>{
  const [b,r]=channel(),orig=structuredClone([b,r]),opts={trials:2,steps:120,probes:10}
  const p=jointSolve(b,r,opts)
  assert.deepEqual(jointSolve(b,r,opts),p);assert.deepEqual([b,r],orig)
  assert.equal(jointSolve(b,r,{...opts,probes:0}).cooptimization.tested,0)
  assert.deepEqual(jointSolve(b,r,{...opts,placementOnly:true}),solve(b,r,opts))
})
test('只有同一原始快照的完整任务能提供逐网过孔反馈',()=>{
  const native={snapshot:{target:{doc:'d',project:'p'},parts:read('channel').parts},version:'4.1.128',session:'s'}
  const report={...native,target:native.snapshot.target,captureHash:'123',state:'completed',partial:false,
    measurements:{nets:[{name:'SIG1',vias:2},{name:'unrelated',vias:5}]}}
  const weights=feedbackFrom(report,native,'123')
  assert.deepEqual(weights,{SIG1:1.4})
  for(const patch of [{state:'failed'},{partial:true},{version:'4.1.129'},{captureHash:'xx'},{target:{doc:'e'}}])
    assert.throws(()=>feedbackFrom({...report,...patch},native,'123'),/不匹配/)
  const [b,r]=channel(),opts={trials:1,steps:100,probes:0}
  assert.ok(jointSolve(b,r,{...opts,feedback:weights}).reference.jointCost>jointSolve(b,r,opts).reference.jointCost)
})
test('预览可切换基线、热区、底层和高亮网络，未连通红线只在基线出现',()=>{
  const [b,r]=channel(),page=preview([jointSolve(b,r)])
  const dom={},get=id=>dom[id]??={checked:id!=='links',replaceChildren(...c){this.children=c}}
  const net={dataset:{net:0}}
  const document={getElementById:get,createElement:()=>({setAttribute(){}}),querySelectorAll:k=>k==='[data-net]'?[net]:[]}
  vm.runInNewContext(page.split('<script>')[1].split('</script>')[0],{document,Option:class{}},{timeout:2500})
  assert.match(get('a').innerHTML,/stroke-dasharray/);assert.doesNotMatch(get('b').innerHTML,/stroke-dasharray/)
  assert.match(get('failure').textContent,/SIG4/)
  assert.match(get('b').innerHTML,/#66baff/)
  net.onclick();assert.match(get('hint').textContent,/高亮网络/)
  for(const id of ['bottom','heat','base']){get(id).checked=false;get(id).onchange()}
  assert.doesNotMatch(get('b').innerHTML,/#66baff|#fb792a|NaN|undefined/)
  assert.doesNotMatch(get('a').innerHTML,/polyline/)
})

test('独立逐格核对电气优化后的主路径、异网交叉与支路连通',async()=>{
  const {smartSolve}=await import('../src/smart.js')
  for(const n of ['mcu','buck','usb']){
    const b=read(n),r=read(n+'.rules'),p=smartSolve(b,r),m=model(b,r)
    for(const c of p.candidates)verify(m,c)
  }
})

import {floorSolve} from '../src/global.js'
for(const n of ['mixed','array120'])test(n+' · 全板布局和双面端点独立寻路校验',()=>{
  const b=read(n),r=read(n+'.rules'),m=model(b,r),p=floorSolve(b,r),best=p.candidates[0]
  assert.equal(p.analysis.version,'0.4.0')
  assert.equal(best.route.missed,0)
  assert.equal(best.route.exhausted,false)
  for(const c of p.candidates){
    assert.deepEqual(audit(m,c.poses),[])
    assert.equal(c.route.missed,0)
    verify(m,c)
  }
  if(n==='mixed'){
    assert.deepEqual(best.layout.flipped,['R13','R14'])
    assert.equal(best.electrical.diff.length,3)
    assert.equal(best.layout.violations,0)
    assert.ok(best.layout.aligned>=p.reference.layout.aligned)
    assert.equal(p.analysis.baseline,'0.3.0')
  }else{
    assert.equal(p.analysis.floor.mode,'fast')
    assert.equal(best.route.links,216)
    assert.equal(best.layout.aligned,112)
    assert.ok(best.route.mm<400)
  }
})
