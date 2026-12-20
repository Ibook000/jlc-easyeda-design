// Inputs establish a reading direction. Cycles/feedback remain in the same block.
export function arrange(group,pins){
  const refs=group.refs
  if(!Array.isArray(refs)||!refs.length||!refs.every(k=>Object.hasOwn(pins,k))||new Set(refs).size!==refs.length)
    throw Error('自动排版的位号缺失或重复')
  const ids=new Set(refs),links=new Map(refs.map(k=>[k,new Set()]))
  const nets=new Map()
  for(const r of refs)for(const n of Object.values(pins[r])){
    if(!n||/^(?:[ADP]?GND|VSS|VDD|VCC|VBUS|[+]?\d+V\d*)$/i.test(n))continue
    if(!nets.has(n))nets.set(n,new Set())
    nets.get(n).add(r)
  }
  for(const members of nets.values())if(members.size<=6)for(const a of members)for(const b of members)
    if(a!==b)links.get(a).add(b)
  const remaining=new Set(refs),levels=new Map()
  const roots=group.inputs??[]
  if(!Array.isArray(roots)||!roots.every(k=>ids.has(k)))throw Error('模块输入位号未知')
  function grow(frontier){
    let depth=0
    while(frontier.length){
      const next=[]
      for(const r of frontier)if(remaining.delete(r)){
        levels.set(r,depth)
        next.push(...links.get(r))
      }
      frontier=next;depth++
    }
  }
  grow(roots)
  for(const r of remaining)grow([r])
  const cols=Array.from({length:Math.max(...levels.values())+1},()=>[])
  for(const [r,i] of levels)cols[i].push(r)
  if(cols.length===1){
    const width=Math.ceil(Math.sqrt(refs.length))
    return refs.reduce((a,r,i)=>{if(i%width===0)a.push([]);a.at(-1).push(r);return a},[])
  }
  // Alternate barycentric sweeps to bring neighbors into matching rows.
  for(let sweep=0;sweep<4;sweep++){
    const step=sweep%2?-1:1
    for(let i=step>0?1:cols.length-2;i>=0&&i<cols.length;i+=step){
      const prev=cols[i-step],score=r=>{
        const indices=prev.map((p,k)=>links.get(r).has(p)?k:-1).filter(k=>k>=0)
        return indices.length?indices.reduce((a,b)=>a+b,0)/indices.length:prev.length
      }
      cols[i].sort((a,b)=>score(a)-score(b))
    }
  }
  const h=Math.max(...cols.map(c=>c.length))
  return Array.from({length:h},(_,i)=>cols.map(c=>c[i-Math.floor((h-c.length)/2)]??null))
}
