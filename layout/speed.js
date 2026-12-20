import {readFileSync} from 'node:fs'
import {smartSolve} from './src/smart.js'
import {floorSolve} from './src/global.js'
const read=k=>JSON.parse(readFileSync(new URL('./examples/array120'+k+'.json',import.meta.url),'utf8'))
const board=read(''),rules=read('.rules'),{floorplan,...old}=rules
const samples={v03:[],fast:[]}
for(let i=0;i<6;i++){
  for(const mode of i%2?['fast','v03']:['v03','fast']){
    const t=performance.now(),p=mode==='fast'?floorSolve(board,rules,{fast:true}):smartSolve(board,old)
    const elapsed=+(performance.now()-t).toFixed(2),best=p.candidates[0]
    if(best.route.exhausted||best.route.missed||best.score.issues.length)throw Error('无效结果')
    if(i)samples[mode].push({elapsedMS:elapsed,mm:best.route.mm,vias:best.route.viaCount,links:best.route.links})
  }
}
const median=k=>samples[k].map(x=>x.elapsedMS).sort((a,b)=>a-b)[2]
console.log(JSON.stringify({node:process.version,platform:process.platform,seed:73,
  medianMS:{v03:median('v03'),fast:median('fast')},samples},null,2))
