import {need,validateBom} from './selection.mjs'

// A requirement belongs to the socket, not to a candidate. Missing values never pass.
export function shortlist(spec){
  const {title,requirements,fixture,positions}=spec
  need(Array.isArray(positions)&&positions.length,'缺少 positions 选型需求')
  const parts=[],rows=[],refs=new Set()
  for(const {ref,role,tests,choices,packages,selected} of positions){
    need(typeof ref==='string'&&!refs.has(ref)&&Array.isArray(choices)&&choices.length&&Array.isArray(tests)&&tests.length,'位号不唯一或缺少选项、比较条件 '+ref)
    refs.add(ref)
    need(tests.every(t=>t.name&&t.unit&&Number.isFinite(t.limit)&&['>=','<=','='].includes(t.op))&&
      new Set(tests.map(t=>t.name)).size===tests.length,'无效或重复的选型指标 '+ref)
    need(packages===undefined||Array.isArray(packages)&&packages.length,'无效封装清单 '+ref)
    const ids=new Set()
    for(const {ratings,...choice} of choices){
      need(typeof choice.lcsc==='string'&&choice.lcsc&&!ids.has(choice.lcsc),'候选立创编号缺失或重复 '+ref)
      ids.add(choice.lcsc)
      const checks=tests.map(t=>({...t,actual:ratings?.[t.name]}))
      const p={...choice,ref,role,checks},problems=[]
      if(packages&&!packages.includes(choice.package))problems.push('封装不在允许范围')
      for(const c of checks){
        if(!Number.isFinite(c.actual))problems.push('缺少 '+c.name)
        else if(!(c.op==='>='?c.actual>=c.limit:c.op==='<='?c.actual<=c.limit:c.actual===c.limit))
          problems.push(c.name+' '+c.actual+c.unit+' 不满足 '+c.op+c.limit+c.unit)
      }
      if(!problems.length)try{validateBom({title,requirements,parts:[p]},!fixture)}catch(e){problems.push(e.message)}
      const chosen=choice.lcsc===selected
      rows.push({ref,role,lcsc:choice.lcsc,mpn:choice.mpn,package:choice.package,checks,chosen,problems})
      if(chosen&&!problems.length)parts.push(p)
    }
    if(selected)need(ids.has(selected),ref+' 所选编号不在候选中')
  }
  const bom=parts.length===positions.length?validateBom({title,requirements,fixture,parts},!fixture):null
  return {rows,bom,pending:[...refs].filter(ref=>!parts.some(p=>p.ref===ref))}
}
