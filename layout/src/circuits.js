import {isGround,isPower,check,pinAt} from './model.js'
export const label=p=>p.ref+'.'+p.pin
const unique=a=>[...new Set(a)]
const ic=p=>/^(U|IC)\d/i.test(p.ref)
const cap=p=>/^C\d/i.test(p.ref)&&p.links.length===2&&p.pads.length===2
const group=(list,f)=>{const map=new Map()
  for(const item of list){const k=f(item);if(!map.has(k))map.set(k,[]);map.get(k).push(item)}
  return map
}
// Rectangular minimum-cost assignment, one unique column per row, allowing dummy slots.
// The index order is stable, including equal-cost assignments.
export function assign(cost){
  const n=cost.length,m=cost[0]?.length||0
  check(m>=n&&cost.every(row=>row.length===m&&row.every(Number.isFinite)),'匹配矩阵无效')
  const u=new Float64Array(n+1),v=new Float64Array(m+1),p=new Int32Array(m+1),way=new Int32Array(m+1)
  for(let i=1;i<=n;i++){
    p[0]=i
    const min=new Float64Array(m+1).fill(Infinity),used=new Uint8Array(m+1)
    let j=0
    do{
      used[j]=1
      const row=p[j]
      let delta=Infinity,next=0
      for(let k=1;k<=m;k++)if(!used[k]){
        const val=cost[row-1][k-1]-u[row]-v[k]
        if(val<min[k]){min[k]=val;way[k]=j}
        if(min[k]<delta){delta=min[k];next=k}
      }
      for(let k=0;k<=m;k++)if(used[k]){u[p[k]]+=delta;v[k]-=delta}else min[k]-=delta
      j=next
    }while(p[j])
    do{const prev=way[j];p[j]=p[prev];j=prev}while(j)
  }
  const out=Array(n)
  for(let j=1;j<=m;j++)if(p[j])out[p[j]-1]=j-1
  return out
}

export function detect(m,poses=m.initial,extended=false){
  const cfg=m.r.electrical
  const allowed=['rails','grounds','ignore','powerPins','differential','probes','extraVias']
  check(cfg&&typeof cfg==='object'&&!Array.isArray(cfg)&&Object.keys(cfg).every(k=>allowed.includes(k)),'未知 electrical 规则')
  for(const k of allowed.filter(k=>!['probes','extraVias'].includes(k)))if(Object.hasOwn(cfg,k))
    check(Array.isArray(cfg[k])&&cfg[k].every(v=>k==='differential'?Array.isArray(v)&&v.length===2&&v.every(a=>typeof a==='string'):typeof v==='string'),'无效 electrical.'+k)
  const probes=cfg.probes??96
  check(Number.isInteger(probes)&&probes>=0&&probes<=250,'electrical.probes 必须是 0–250 之间的整数')
  const ignore=new Set(cfg.ignore||[]),all=m.parts.flatMap(p=>p.links),byName=group(all,label),allNets=group(all,p=>p.net)
  for(const r of ignore)check(m.parts.some(p=>p.ref===r),'无法排除未知位号 '+r)
  for(const net of [...cfg.rails||[],...cfg.grounds||[]])check(allNets.has(net),'未知电源或地网 '+net)
  const gnd=n=>isGround(n)||cfg.grounds?.includes(n)
  const power=n=>isPower(n)||cfg.rails?.includes(n)
  for(const n of allNets.keys())check(!(gnd(n)&&power(n)),'电源与回流网分类冲突 '+n)
  const parts=m.parts.filter(p=>!ignore.has(p.ref)),hubs=parts.filter(ic)
  const pins=parts.flatMap(p=>p.links),nets=group(pins,p=>p.net)
  const modules=[],caps=[],clocks=[],bucks=[],diffs=[],warnings=[]
  const add=(kind,name,refs,ns,why)=>modules.push({kind,name,refs:unique(refs),nets:unique(ns),why})
  const range=(a,b)=>{const [x,y]=pinAt(m,poses,a),[u,v]=pinAt(m,poses,b);return Math.hypot(x-u,y-v)}
  const explicit=(x,y)=>m.pairs.some(q=>q.kind==='指定'&&
    ((label(q.a)===label(x)&&label(q.b)===label(y))||(label(q.b)===label(x)&&label(q.a)===label(y))))
  const capacitors=parts.filter(cap).map(p=>({ref:p.ref,signal:p.links.find(q=>!gnd(q.net)),ground:p.links.find(q=>gnd(q.net))}))
    .filter(c=>c.signal&&c.ground)
  const specified=cfg.powerPins?new Set(cfg.powerPins):null
  for(const k of specified||[]){
    const [q]=byName.get(k)||[]
    check(q&&byName.get(k).length===1&&ic(q)&&power(q.net)&&!ignore.has(q.ref),'无效电源脚 '+k)
  }
  const supplies=hubs.flatMap(p=>p.links.filter(q=>power(q.net)&&(!specified||specified.has(label(q)))))
  const candidates=capacitors.filter(c=>power(c.signal.net)),used=new Set(),taken=new Set()
  function returnPin(pin,c){
    const targets=m.parts[pin.i].links.filter(p=>c.ground.net===p.net)
    return targets.sort((x,y)=>range(pin,x)-range(pin,y))[0]
  }
  function bind(pin,c,source){
    const g=returnPin(pin,c)
    if(!g)return false
    caps.push({pin,g,positive:c.signal,negative:c.ground,source})
    taken.add(label(pin));used.add(c.ref)
    return true
  }
  // User-defined pin pairs reserve their assigned capacitors before the global match.
  for(const c of candidates){
    const known=supplies.filter(p=>p.net===c.signal.net&&explicit(p,c.signal))
    if(known.length>1){
      used.add(c.ref);warnings.push(c.ref+' 对应多个指定电源脚，跳过自动配对')
    }else if(known.length===1&&!bind(known[0],c,'指定')){
      used.add(c.ref);warnings.push(c.ref+' 与指定芯片没有同名回流网')
    }
  }
  for(const [net,slots] of group(supplies.filter(q=>!taken.has(label(q))),p=>p.net)){
    const cc=candidates.filter(c=>!used.has(c.ref)&&c.signal.net===net)
    const ok=slots.filter(p=>byName.get(label(p)).length===1)
    if(!cc.length||!ok.length)continue
    if(ok.length>256||cc.length>512){warnings.push(net+' 规模过大，请指定配对');continue}
    const penalty=1000*(1+Math.hypot(m.bounds[2]-m.bounds[0],m.bounds[3]-m.bounds[1]))
    const matrix=ok.map(q=>cc.map(c=>{
      const g=returnPin(q,c)
      return g?range(q,c.signal)+.35*range(g,c.ground):penalty*3
    }).concat(Array(ok.length).fill(penalty)))
    assign(matrix).forEach((j,i)=>{if(j<cc.length&&matrix[i][j]<penalty)bind(ok[i],cc[j],'推断')})
  }
  for(const u of hubs){
    const matches=caps.filter(c=>c.pin.i===u.i)
    if(matches.length)add('decap',u.ref+' · 电源去耦候选',[u.ref,...matches.map(c=>c.positive.ref)],
      matches.flatMap(c=>[c.pin.net,c.g.net]),matches.map(c=>label(c.pin)+' ↔ '+label(c.positive)+'（'+c.source+'）').join('，'))
  }
  // Only infer integrated buck-like stages with both an input bypass and a filtered output.
  for(const l of parts.filter(p=>/^L\d/i.test(p.ref)&&p.links.length===2)){
    const sw=l.links.find(q=>/^(?:SW|LX|PHASE|SW_NODE)(?:_?\d+)?$/i.test(q.net))
    const out=l.links.find(q=>q!==sw)
    if(!sw||!out||out.net===sw.net||gnd(out.net))continue
    const drivers=hubs.filter(u=>u.links.some(q=>q.net===sw.net))
    if(drivers.length!==1){warnings.push(l.ref+' 的开关节点不唯一，跳过 Buck 推断');continue}
    const u=drivers[0],s=u.links.filter(q=>q.net===sw.net).sort((a,b)=>Number(explicit(b,sw))-Number(explicit(a,sw))||range(a,sw)-range(b,sw))[0]
    const input=caps.filter(c=>c.pin.i===u.i&&c.pin.net!==out.net&&/^(?:V(?:IN|BUS|BAT|CC)|\+?\d)/i.test(c.pin.net))
      .sort((a,b)=>Number(b.source==='指定')-Number(a.source==='指定')||range(a.pin,a.positive)-range(b.pin,b.positive))[0]
    if(!input){warnings.push(u.ref+' 缺少可确认的 Buck 输入电容或回流脚');continue}
    const output=capacitors.filter(c=>c.signal.net===out.net&&c.ground.net===input.g.net)
      .sort((a,b)=>Number(explicit(b.signal,out))-Number(explicit(a.signal,out))||range(out,a.signal)-range(out,b.signal))[0]
    if(!output){warnings.push(l.ref+' 缺少同地的输出电容，跳过 Buck 推断');continue}
    used.add(output.ref)
    const fb=u.links.find(q=>/^(?:FB|VFB)(?:_?\d+)?$/i.test(q.net))
    const feedback=fb?(nets.get(fb.net)||[]).filter(p=>/^R\d/i.test(p.ref)):[]
    bucks.push({input,s,sw,out,output,fb,feedback})
    add('buck',u.ref+' · Buck 候选',[u.ref,l.ref,input.positive.ref,output.ref,...feedback.map(p=>p.ref)],
      [input.pin.net,sw.net,out.net,...(fb?[fb.net]:[])],'输入电容、开关节点、电感和输出电容形成降压拓扑候选')
  }
  for(const c of candidates)if(!used.has(c.ref))warnings.push(c.ref+' 未分配电源脚，可能是储能电容或缺少回流信息')
  for(const p of supplies)if(!taken.has(label(p)))warnings.push(label(p)+' 尚无独立配对，请核对引脚功能')
  for(const y of parts.filter(p=>/^(?:Y|X|XTAL)\d/i.test(p.ref))){
    const signals=y.links.filter(q=>!power(q.net)&&!gnd(q.net))
    if(signals.length!==2||signals[0].net===signals[1].net||y.links.some(q=>power(q.net)))continue
    const drivers=hubs.filter(u=>signals.every(t=>u.links.filter(q=>q.net===t.net).length===1))
    if(drivers.length!==1){warnings.push(y.ref+' 找不到唯一的双端晶振驱动器');continue}
    const u=drivers[0]
    const arms=signals.map(pad=>({pad,pin:u.links.find(q=>q.net===pad.net),
      loads:capacitors.filter(c=>c.signal.net===pad.net).map(c=>c.signal)}))
    clocks.push({arms})
    add('clock',y.ref+' · 外部晶振候选',[u.ref,y.ref,...arms.flatMap(a=>a.loads.map(q=>q.ref))],
      signals.map(q=>q.net),'双端连接同一芯片，识别到 '+arms.flatMap(a=>a.loads).length+' 个对地负载电容候选')
  }
  function differential(a,b,manual,standard='USB'){
    const pos=nets.get(a)||[],neg=nets.get(b)||[]
    const valid=a!==b&&![a,b].some(n=>gnd(n)||power(n))&&pos.length===2&&neg.length===2&&
      pos[0].i!==pos[1].i&&pos.every(q=>neg.some(r=>q.i===r.i))&&[a,b].every(n=>allNets.get(n)?.length===2)
    if(!valid){
      check(!manual,'差分对需为同两器件间的两条独立点对点网络 '+a+' / '+b)
      warnings.push(a+' / '+b+' 含分支或端点不一致，未作为差分对')
      return
    }
    if(diffs.some(d=>d.arms.some(t=>[a,b].includes(t.pin.net))))return
    const arms=[pos,neg].map(s=>({pin:s.find(q=>q.i===pos[0].i),pad:s.find(q=>q.i===pos[1].i)}))
    diffs.push({arms})
    add('diff',a+' / '+b+' · 差分候选',pos.map(p=>p.ref),[a,b],manual?'用户指定的差分网':standard+' 成对网名及两端位号均匹配')
  }
  for(const [a,b] of cfg.differential||[])differential(a,b,true)
  for(const a of nets.keys())if(/^USB\d*[_-]?D(?:P|\+)$/i.test(a)){
    const b=a.slice(0,-1)+(a.endsWith('+')?'-':a.endsWith('p')?'m':'M')
    if(nets.has(b))differential(a,b,false)
  }
  if(extended){
    const canon=new Map([...nets.keys()].map(n=>[n.toUpperCase(),n]))
    for(const a of nets.keys()){
      let partner,standard
      if(/^CAN[0-9]*[_-]?H$/i.test(a)){partner=a.slice(0,-1)+'L';standard='CAN'}
      if(/^(?:(?:ETH(?:ERNET)?|PHY)[0-9]*[_-]?(?:TX|RX)|MDI[_-]?[0-3ABCD])[_-]?(?:P|[+])$/i.test(a)){
        partner=a.slice(0,-1)+(a.endsWith('+')?'-':'N');standard='以太网'
      }
      if(partner&&canon.has(partner.toUpperCase()))differential(a,canon.get(partner.toUpperCase()),false,standard)
    }
  }
  const named=[['bus','I²C 接口',/^(?:I2C\d*[_-]?)?(?:SDA|SCL)\d*$/i],['serial','串口',/^(?:UART\d*[_-]?)?(?:TX|RX)D?\d*$/i],
    ['spi','SPI 接口',/^(?:SPI\d*[_-]?)?(?:MOSI|MISO|SCK|CS)\d*$/i],['analog','模拟信号',/^(?:ADC|AIN|AOUT|DAC)(?:[_-]?\d+)?$/i]]
  for(const [kind,name,re] of named){
    const ns=[...nets.keys()].filter(n=>re.test(n)&&nets.get(n).length>=2)
    if(ns.length)add(kind,name,ns.flatMap(n=>nets.get(n).map(q=>q.ref)),ns,'根据命名和共同网络归类，需复核')
  }
  for(const [n,links] of nets)if(!power(n)&&!gnd(n)&&links.length===2&&links.some(p=>/^D\d/i.test(p.ref))&&links.some(p=>/^R\d/i.test(p.ref)))
    add('led','二极管支路 · '+n,links.map(q=>q.ref),[n],'电阻与二极管直接相连')
  const extraVias=cfg.extraVias??(clocks.length||diffs.length?2:0)
  check(Number.isInteger(extraVias)&&extraVias>=0&&extraVias<=10,'electrical.extraVias 必须是 0–10 之间的整数')
  return {probes,extraVias,modules,caps,clocks,bucks,diffs,warnings}
}
