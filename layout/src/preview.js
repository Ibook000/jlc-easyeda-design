import {model,boxOf,pinAt,face,angleOf} from './model.js'
import {ratsnest,moves} from './solver.js'
import {readFileSync} from 'node:fs'
export function view(plan){
  const m=model(plan.board,plan.rules), {parts,bounds,r}=m
  function frame(poses,score,route,electrical,layout){
    return {score,route,electrical,layout,lines:ratsnest(m,poses),pairs:m.pairs.map(p=>[pinAt(m,poses,p.a),pinAt(m,poses,p.b)]),
      parts:parts.map((p,i)=>{
        const a=poses[i]
        return {ref:p.ref,fixed:p.fixed,b:boxOf(p,a),angle:angleOf(p,a),layer:face(p,a),both:p.bothSides,x:a.x,y:a.y,
          pads:p.pads.map((q,k)=>[...pinAt(m,poses,{i,k}),q.pin,q.net])}
      })}
  }
  return {name:plan.board.name,bounds,keepouts:r.keepouts,live:!!plan.native,
    before:frame(m.initial,plan.before),options:plan.candidates.map(c=>frame(c.poses,c.score,c.route,c.electrical,c.layout)),
    baseline:plan.reference?frame(plan.reference.poses,plan.reference.score,plan.reference.route,plan.reference.electrical,plan.reference.layout):null,
    analysis:plan.analysis,co:plan.cooptimization,
    changes:plan.candidates.map(c=>moves(m,c.poses))}
}
export function preview(plans){
  const json=JSON.stringify(plans.map(view)).replaceAll('<','\\u003c')
  return readFileSync(new URL('./template.html',import.meta.url),'utf8').replace('/*DATA*/',()=>json)
}
