import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {model,boxOf,audit} from '../src/model.js'
import {solve} from '../src/solver.js'
import {preview} from '../src/preview.js'
const read=key=>JSON.parse(readFileSync(new URL('../examples/'+key+'.json',import.meta.url),'utf8'))
for(const name of ['ne555','mcu','buck'])test(name+' · 合法化、距离、交叉、基线和固定器件',()=>{
  const b=read(name),r=read(name+'.rules'),m=model(b,r),result=solve(b,r)
  assert.ok(result.candidates.length>=2)
  assert.ok(result.candidates[0].score.hpwl<result.before.hpwl)
  assert.ok(result.candidates[0].score.crossings<=result.before.crossings)
  for(const c of result.candidates){
    assert.deepEqual(audit(m,c.poses),[])
    const boxes=m.parts.map((p,i)=>{
      const o=c.poses[i]
      if(p.fixed)assert.deepEqual(o,m.initial[i])
      const b=boxOf(p,o)
      assert.ok(b[0]>=m.bounds[0]+r.edge-1e-5&&b[1]>=m.bounds[1]+r.edge-1e-5)
      assert.ok(b[2]<=m.bounds[2]-r.edge+1e-5&&b[3]<=m.bounds[3]-r.edge+1e-5)
      return b
    })
    boxes.forEach(([l,b,x,y],i)=>{
      for(const [p,q,u,v] of [...boxes.slice(i+1),...(r.keepouts||[])])
        assert.ok(Math.max(p-x,q-y,l-u,b-v)>=r.gap-1e-5)
    })
    for(const v of c.score.pairs)if(v.max)assert.ok(v.mm<=v.max+1e-6)
  }
})
test('种子可复现，输入保持不变',()=>{
  const b=read('ne555'),orig=structuredClone(b),opt={seed:15,trials:2,steps:1200}
  assert.deepEqual(solve(b,{},opt),solve(b,{},opt));assert.deepEqual(b,orig)
})
test('拒绝位号拼写错误、负间距、未知规则和不存在的焊盘',()=>{
  for(const r of [{fixed:['JJ']},{gap:-1},{gaap:1},{pairs:[{a:'R1.1',b:'U1.89'}]}])assert.throws(()=>model(read('ne555'),r))
})
test('固定件互相冲突、全板禁放及不可能的距离约束不可导出',()=>{
  let b=read('ne555')
  for(const rules of [{keepouts:[b.bounds]},{pairs:[{a:'U1.2',b:'C1.1',max:0.0001}]}])assert.throws(()=>solve(b,rules,{trials:2,steps:60}),/未找到/)
  b.parts[1].locked=true;b.parts[1].x=b.parts[0].x;b.parts[1].y=b.parts[0].y
  assert.throws(()=>solve(b,{}, {trials:1,steps:5}))
})
test('底面、插件和机械件锁定，非中心原点包围盒随器件旋转',()=>{
  const b=read('ne555')
  b.parts[1].layer=2;b.parts[2].tht=true;b.parts[3].box=[-1,-2,3,4]
  const m=model(b)
  for(const k of ['J1','R1','D1'])assert.ok(m.parts.find(p=>p.ref===k).fixed)
  assert.deepEqual(boxOf(m.parts.find(p=>p.ref==='U1'),{x:5,y:4,t:1}),[1,3,7,7])
})
test('预览脚本渲染、切换方案与案例、缩放和转义（模拟 DOM）',()=>{
  const plans=['ne555','mcu','buck'].map(n=>solve(read(n),read(n+'.rules')))
  plans[0].board.name='</script><script>throw 0</script>'
  const page=preview(plans)
  assert.equal(page.split('<script>').length,2)
  const dom={}, get=id=>dom[id]??={checked:true,replaceChildren(...children){this.children=children}}
  const document={getElementById:get,createElement:()=>({setAttribute(){}}),querySelectorAll:()=>[]}
  const script=page.split('<script>')[1].split('</script>')[0]
  vm.runInNewContext(script,{document,Option:class{}},{timeout:2500})
  for(let i=0;i<3;i++){
    get('case').onchange({target:{value:i}})
    for(const button of get('ranks').children){
      button.onclick();get('plus').onclick();get('reset').onclick()
      for(const id of ['a','b']){
        assert.match(get(id).innerHTML,/<svg.*<\/svg>/)
        assert.doesNotMatch(get(id).innerHTML,/NaN|undefined|Infinity/)
      }
    }
  }
})
