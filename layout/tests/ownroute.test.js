import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {model} from '../src/model.js'
import {routeBoard,clearanceAudit} from '../src/ownroute.js'
import {routeRequest} from '../src/native.js'
const read=n=>JSON.parse(readFileSync(new URL('../examples/'+n+'.json',import.meta.url),'utf8'))

test('自研布线输出真实线宽与过孔，几何间距自检为零且可复现',()=>{
  for(const n of ['buck','usb']){
    const m=model(read(n),read(n+'.rules'))
    const r=routeBoard(m,m.initial),again=routeBoard(m,m.initial)
    assert.deepEqual(again,r)
    assert.equal(r.missed,0);assert.equal(r.exhausted,false)
    assert.deepEqual(r.issues,[])
    assert.ok(r.tracks.length>0&&r.vias.length>0)
    for(const t of r.tracks){
      assert.ok([1,2].includes(t.layer))
      assert.ok([0.2,0.5].includes(t.width),t.net+' 线宽应按信号/电源规则取值')
      assert.equal(t.width,/^(GND|AGND|DGND|PGND|VSS|0V)$/i.test(t.net)||/^(VBUS|VDD|VIN|VOUT|3V3|5V)$/i.test(t.net)?0.5:0.2)
      assert.ok(t.points.length>=2)
      for(let i=1;i<t.points.length;i++)assert.ok(t.points[i][0]!==t.points[i-1][0]||t.points[i][1]!==t.points[i-1][1])
    }
    for(const v of r.vias){assert.equal(v.diameter,0.6);assert.equal(v.drill,0.3);assert.deepEqual(v.layers,[1,2])}
    let len=0
    for(const t of r.tracks)if(!t.stub)for(let i=1;i<t.points.length;i++)len+=Math.hypot(t.points[i][0]-t.points[i-1][0],t.points[i][1]-t.points[i-1][1])
    assert.ok(Math.abs(len-r.mm)<0.02,'走线长度与直线段合计一致')
    assert.deepEqual(clearanceAudit(m,m.initial,r,{}),[])
  }
})

test('方向感知 A* 的拐角代价能减少 USB 板无用转弯且不产生间距问题',()=>{
  const turns=p=>p.tracks.reduce((s,t)=>s+(t.stub?0:Math.max(0,t.points.length-2)),0)
  const m=model(read('usb'),read('usb.rules'))
  const clean=routeBoard(m,m.initial)
  const flat=model(read('usb'),{...read('usb.rules'),routing:{bendCost:0}})
  const raw=routeBoard(flat,flat.initial)
  assert.equal(clean.missed,0);assert.deepEqual(clean.issues,[])
  assert.ok(turns(clean)<turns(raw),'默认拐角代价应少于零拐角代价的转弯数')
  for(const t of clean.tracks)if(!t.stub)for(let i=2;i<t.points.length;i++){
    const a=t.points[i-2],b=t.points[i-1],c=t.points[i]
    const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-b[0],vy=c[1]-b[1]
    assert.ok((ux*vx+uy*vy)/Math.hypot(ux,uy)/Math.hypot(vx,vy)>0.7,'不允许 90° 直角走线')
  }
  for(const routing of [{bendCost:-1},{bendCost:21}])
    assert.throws(()=>routeBoard(model(read('usb'),{routing}),null),/试布线/)
  const wide=routeBoard(model(read('usb'),{routing:{currents:{VBUS:1}}}),m.initial)
  assert.equal(wide.missed,0);assert.deepEqual(wide.issues,[])
  assert.equal(wide.widths.VBUS,0.31)
  assert.equal(wide.tracks.filter(t=>t.net==='VBUS').every(t=>t.width===0.31),true)
  assert.throws(()=>routeBoard(model(read('usb'),{routing:{currents:{VBUS:-1}}}),null),/电流表/)
})

test('按网络覆盖线宽并对间距、过孔参数做范围检查',()=>{
  const b=read('usb'),rules=read('usb.rules')
  const m=model(b,{...rules,routing:{...(rules.routing||{}),widths:{VBUS:0.4}}})
  const r=routeBoard(m,m.initial)
  const wide=r.tracks.filter(t=>t.net==='VBUS')
  assert.ok(wide.length>0&&wide.every(t=>t.width===0.4))
  assert.ok(r.tracks.filter(t=>['USB_DP','USB_DM','SDA','SCL'].includes(t.net)&&!t.stub).every(t=>t.width===0.2))
  assert.ok(r.tracks.filter(t=>t.net==='GND'&&!t.stub).every(t=>t.width===0.5))
  assert.equal(clearanceAudit(m,m.initial,r,{}).length,0)
  for(const routing of [{viaDiameter:0.3,viaDrill:0.3},{trackWidth:0},{clearance:-1},{widths:{A:0}},{bogus:1}])
    assert.throws(()=>routeBoard(model(b,{routing}),null),/试布线|过孔|线宽/)
})

test('独立几何核对能发现不同网络间距不足，同层与跨层区分',()=>{
  const m=model(read('usb'),read('usb.rules'))
  const plan={tracks:[{net:'A',layer:1,width:0.2,points:[[5,5],[10,5]]},{net:'B',layer:1,width:0.2,points:[[5,5.25],[10,5.25]]}],vias:[]}
  assert.ok(clearanceAudit(m,m.initial,plan,{}).some(i=>/间距/.test(i.ref)))
  plan.tracks[1].layer=2
  assert.ok(!clearanceAudit(m,m.initial,plan,{}).some(i=>/间距/.test(i.ref)))
})

test('异层端点自动打过孔，通孔焊盘直接换层，阻断与预算耗尽分别报告',()=>{
  const b=read('channel');b.parts=b.parts.slice(0,2)
  for(const p of b.parts)p.pads=p.pads.slice(0,1)
  b.parts[1].layer=2
  const m=model(b)
  const r=routeBoard(m,m.initial)
  assert.equal(r.viaCount,1);assert.equal(r.missed,0);assert.deepEqual(r.vias[0].layers,[1,2])
  assert.ok(r.tracks.some(t=>t.layer===1)&&r.tracks.some(t=>t.layer===2))
  b.parts[0].tht=true
  assert.equal(routeBoard(model(b),null).viaCount,0)
  const wall=routeBoard(model(b,{keepouts:[[7,0,9,10]]}),null)
  assert.ok(wall.missed>=1);assert.ok(wall.failed.every(f=>f.reason==='blocked'))
  const limited=routeBoard(model(b,{routing:{budget:1}}),null)
  assert.ok(limited.exhausted&&limited.failed.every(f=>f.reason==='budget'))
})

test('布线计划转写入请求：毫米转密耳并拒绝有间距问题的计划',()=>{
  const m=model(read('buck'),read('buck.rules'))
  const routing=routeBoard(m,m.initial)
  const plan={format:'route-plan/1',cliVersion:'4.1.128',snapshot:{target:{doc:'d'}},routing}
  const req=routeRequest(plan)
  assert.equal(req.action,'route');assert.equal(req.version,'4.1.128')
  assert.ok(req.operations.some(o=>o.kind==='track')&&req.operations.some(o=>o.kind==='via'))
  const t=req.operations.find(o=>o.kind==='track')
  assert.ok(Number.isInteger(t.x1)&&Number.isInteger(t.width)&&t.width===Math.round(0.2/0.0254))
  assert.throws(()=>routeRequest({...plan,routing:{...routing,issues:[{ref:'间距'}]}}),/间距问题/)
})
