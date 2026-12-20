// Keep the comparison fully reproducible. Time measurements are separate, see speed.js.
import {readFileSync} from 'node:fs'
import {floorSolve} from './src/global.js'
const read=n=>JSON.parse(readFileSync(new URL('./examples/'+n+'.json',import.meta.url),'utf8'))
const seeds=[17,41,73,101,137],cases=['ne555','mcu','buck','channel','usb','mixed','array120']
const metrics=c=>({missed:c.route.missed,mm:c.route.mm,vias:c.route.viaCount,hot:c.route.hotCount,
  exhausted:c.route.exhausted,issues:c.score.issues.length,outside:c.layout.outside,aligned:c.layout.aligned,
  comparable:c.layout.series,gap:c.layout.minGap,violations:c.layout.violations,flipped:c.layout.flipped,
  clock:c.electrical.clock.map(t=>t.mismatch),diff:c.electrical.diff.map(t=>t.mismatch)})
const rows=[],summary=[]
for(const name of cases){
  for(const seed of seeds){
    const p=floorSolve(read(name),read(name+'.rules'),{seed,compare:true})
    const baseline=metrics(p.reference),result=metrics(p.candidates[0])
    if(baseline.exhausted||result.exhausted||result.issues||result.missed>baseline.missed||p.analysis.baseline!=='0.3.0')
      throw Error('实验预算不足、对照失效或约束未满足 '+name+' '+seed)
    rows.push({name,seed,links:p.reference.route.links,baseline,result})
  }
  const sample=rows.filter(x=>x.name===name)
  const avg=(side,k)=>+((sample.reduce((s,x)=>s+x[side][k],0))/sample.length).toFixed(4)
  const stats=Object.fromEntries(['mm','vias','missed','outside','aligned','violations','hot']
    .map(k=>[k,['baseline','result'].map(s=>avg(s,k))]))
  summary.push({name,...stats,connected:sample.filter(x=>!x.result.missed).length})
}
console.log(JSON.stringify({version:'0.4.0',seeds,summary,rows},null,2))
