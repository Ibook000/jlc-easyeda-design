import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {model,pinAt,boxOf,angleOf,padLayer,blocks,audit,inside,hit} from '../src/model.js'
import {Index} from '../src/place.js'
import {zones,assess} from '../src/floorplan.js'
import {floorSolve} from '../src/global.js'
import {detect} from '../src/circuits.js'
import {preview} from '../src/preview.js'
const read=n=>JSON.parse(readFileSync(new URL('../examples/'+n+'.json',import.meta.url)))
const pair=()=>({units:'mm',bounds:[0,0,25,20],name:'test',parts:[1,2].map((layer,i)=>({
  ref:'R'+(i+1),locked:false,x:6,y:6,box:[-1,-.5,2,1],angle:30,layer,
  pads:[{pin:'1',dx:.7,dy:.3,net:'A',layer},{pin:'2',dx:-.5,dy:0,net:'GND',layer}]
}))})

test('仅授权的贴片可翻面，非中心封装镜像后旋转，通孔跨层阻挡',()=>{
  const b=pair(),m=model(b,{floorplan:{flip:['R1']}})
  const o={x:10,y:10,t:1,layer:2},p=m.parts[0]
  assert.deepEqual(boxOf(p,o),[9,8,10.5,11])
  assert.deepEqual(pinAt(m,[o],{i:0,k:0}),[9.7,9.3])
  assert.equal(angleOf(p,o),60)
  assert.equal(padLayer(p,o,p.pads[0]),2)
  assert.equal(padLayer(p,o,{layer:12}),12)
  assert.deepEqual(audit(m,m.initial),[])
  assert.ok(audit(model(b),[o,m.initial[1]]).some(s=>s.includes('层变动')))
  assert.ok(audit(m,[{...m.initial[0],layer:2},m.initial[1]]).some(s=>s.includes('间距')))
  b.parts[1].tht=true
  const mm=model(b,{floorplan:{flip:'passives'}})
  assert.ok(audit(mm,mm.initial).some(s=>s.includes('间距')))
  assert.throws(()=>model(b,{floorplan:{flip:['R2']}}),/通孔/)
  b.parts[0].locked=true
  assert.throws(()=>model(b,{floorplan:{flip:['R1']}}),/固定/)
  assert.throws(()=>model(b,{floorplan:{flip:['R999']}}),/位号/)
})

test('空间分桶判定与逐个碰撞判定一致，支持移除、重插和负坐标',()=>{
  const b=read('mixed'),r=read('mixed.rules')
  b.bounds[0]=-20
  b.parts.find(p=>p.ref==='R1').x=-3
  const m=model(b,r),a=m.initial,idx=new Index(m,a)
  const i=m.parts.findIndex(p=>p.ref==='R13'),p=m.parts[i]
  idx.remove(i)
  for(let n=1;n<=900;n++){
    const o={x:(n*59%327)/4-22,y:(n*19%181)/4-2,t:n%4,layer:1+n%2}
    const box=boxOf(p,o)
    const brute=inside(box,m.bounds,r.edge)&&!r.keepouts.some(k=>hit(k,box,r.gap))&&
      !m.parts.some((q,j)=>i!==j&&blocks(p,o,q,a[j])&&hit(boxOf(q,a[j]),box,r.gap))
    assert.equal(idx.legal(i,o,box),brute)
  }
  idx.insert(i)
  assert.deepEqual(idx.boxes[i],boxOf(p,a[i]))
})
test('识别 CAN 与两对以太网，含支路时只跳过受影响网络',()=>{
  const b=read('mixed')
  function classify(){const m=model(b);return detect(m,m.initial,true)}
  assert.deepEqual(classify().diffs.map(d=>d.arms.map(t=>t.pin.net)).sort(),[
    ['CANH','CANL'],['ETH_RXP','ETH_RXN'],['ETH_TXP','ETH_TXN']])
  b.parts.find(p=>p.ref==='R2').pads[0].net='CANH'
  const d=classify()
  assert.equal(d.diffs.length,2)
  assert.ok(d.warnings.some(w=>w.includes('CANH')))
})
test('模拟和数字区域不会因公共地合并，指定分组、角色和隔离目标生效',()=>{
  const b=read('mixed'),r=read('mixed.rules')
  r.floorplan.blocks={输入:['U1','R1'],输出:['U3','R9']}
  const m=model(b,r),z=zones(m,detect(m,m.initial,true))
  const i=ref=>m.parts.findIndex(p=>p.ref===ref)
  assert.equal(z.kind[i('U5')],'analog')
  assert.equal(z.kind[i('U4')],'mixed')
  assert.equal(z.own[i('R2')],z.own[i('U1')])
  assert.notEqual(z.own[i('R1')],z.own[i('R9')])
  assert.equal(new Set(z.groups.flatMap(g=>g.ids)).size,m.parts.length)
  const a=m.initial.slice()
  a[i('R1')]=a[i('R9')]
  assert.ok(assess(m,a,z).violations>0)
  r.floorplan.blocks.输出.push('R1')
  assert.throws(()=>zones(m,detect(m,m.initial,true)),/多个分区/)
})
test('全板无解时不输出方案，拒绝非法搜索预算和不存在的角色',()=>{
  const b=pair()
  assert.throws(()=>floorSolve(b,{zones:{R1:[0,0,.1,.1]}},{fast:true}),/没有可行/)
  for(const setting of [{passes:0},{maxTrials:NaN},{extraVias:.5},{flip:true},{align:-1},{minGap:4}]){
    assert.throws(()=>model(b,{floorplan:setting}),/floorplan|flip/)
  }
  assert.throws(()=>floorSolve(b,{floorplan:{roles:{R1:'n/a'}}}),/功能类型/)
})
test('模拟预览渲染，切换板面、软分区和基线，不执行输入中的标签',()=>{
  const p=floorSolve(read('mixed'),read('mixed.rules'),{fast:true})
  p.board.name='</script><script>throw 1</script>'
  const script=preview(Array(7).fill(p)).split('<script>')[1].split('</script>')[0]
  const dom={},get=id=>dom[id]??={checked:!['links','heat'].includes(id),value:'0',replaceChildren(...c){this.children=c}}
  const document={getElementById:get,createElement:()=>({setAttribute(){}}),querySelectorAll:()=>[]}
  vm.runInNewContext(script,{document,Option:class{}},{timeout:5000})
  assert.equal(get('case').children.length,7)
  for(let i=0;i<7;i++)get('case').onchange({target:{value:i}})
  assert.ok(get('b').innerHTML.includes('stroke-dasharray'))
  get('regions').checked=false;get('regions').onchange()
  assert.doesNotMatch(get('b').innerHTML,/ · 模拟<\/title>/)
  get('sides').value='2';get('sides').onchange()
  assert.match(get('b').innerHTML,/<title>U5 ·/)
  assert.doesNotMatch(get('b').innerHTML,/<title>U1 ·/)
  get('base').checked=false;get('base').onchange()
  assert.equal(get('label').textContent,'原始布局')
})
