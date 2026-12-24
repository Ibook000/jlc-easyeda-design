// Static routing preview: one self-contained page with real-width copper, vias and unrouted links.
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')

export function routeView(plan){
  const m=plan.board, rt=plan.routing, [x0,y0,x1,y1]=m.bounds, H=110
  const pad=2.5, W=x1-x0, Hh=y1-y0
  const px=(x)=>(x-x0+pad).toFixed(2), py=(y)=>(y1-y+pad).toFixed(2)
  const paths=[]
  for(const p of m.parts){
    const a=plan.poses?.[p.i]||{x:p.x,y:p.y,t:0}
    const box=[a.x+p.box[0],a.y+p.box[1],a.x+p.box[2],a.y+p.box[3]]
    paths.push(`<rect x="${px(box[0])}" y="${py(box[3])}" width="${(box[2]-box[0]).toFixed(2)}" height="${(box[3]-box[1]).toFixed(2)}" fill="rgba(140,160,175,.12)" stroke="#7d8c99" stroke-width="0.09"/>`)
    paths.push(`<text x="${px(a.x)}" y="${py(a.y)}" font-size="0.75" text-anchor="middle" fill="#46586a">${esc(p.ref)}</text>`)
  }
  for(const p of m.parts){
    const a=plan.poses?.[p.i]||{x:p.x,y:p.y,t:0}
    const v=(p.variants?.[a.t+(a.layer&&a.layer!==p.layer?4:0)]?.pads)||p.pads.map(q=>[q.dx,q.dy])
    p.pads.forEach((q,k)=>{
      const [dx,dy]=v[k]||[q.dx,q.dy]
      paths.push(`<circle cx="${px(a.x+dx)}" cy="${py(a.y+dy)}" r="0.22" fill="#d8a63a" stroke="#8a6a1e" stroke-width="0.04"/>`)
    })
  }
  for(const t of rt.tracks||[]){
    const pts=t.points.map(([x,y])=>px(x)+','+py(y)).join(' ')
    paths.push(`<polyline points="${pts}" fill="none" stroke="${t.layer===1?'#ef6c24':'#2f8fe6'}" stroke-width="${t.width}" stroke-linecap="square" stroke-linejoin="miter" opacity=".92"/>`)
  }
  for(const v of rt.vias||[]){
    paths.push(`<circle cx="${px(v.x)}" cy="${py(v.y)}" r="${(v.diameter/2).toFixed(2)}" fill="#2b9c7a" stroke="#0f5c47" stroke-width="0.05"/>`)
    paths.push(`<circle cx="${px(v.x)}" cy="${py(v.y)}" r="${(v.drill/2).toFixed(2)}" fill="#f5f6f4"/>`)
  }
  for(const f of rt.failed||[]){
    paths.push(`<line x1="${px(f.a[0])}" y1="${py(f.a[1])}" x2="${px(f.b[0])}" y2="${py(f.b[1])}" stroke="#c63c3c" stroke-width="0.12" stroke-dasharray="0.5 0.35"/>`)
  }
  paths.unshift(`<rect x="${px(x0)}" y="${py(y1)}" width="${W}" height="${Hh}" fill="#0f2029" stroke="#c9d3d8" stroke-width="0.12"/>`)
  const nets=(rt.stats||[]).map(s=>`<tr><td>${esc(s.name)}</td><td>${s.links}</td><td>${s.missed}</td><td>${s.mm.toFixed(1)}</td><td>${s.vias}</td><td>${s.width}</td></tr>`).join('')
  const fail=(rt.failed||[]).slice(0,12).map(f=>`${esc(f.net)} ${esc(f.from)}→${esc(f.to)}（${esc(f.reason)}）`).join('；')||'无'
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>自研布线预览 · ${esc(m.name)}</title>
<style>body{margin:0;background:#eef2f4;color:#172a36;font:14px/1.6 "Microsoft YaHei","Noto Sans CJK SC",sans-serif}main{max-width:1180px;margin:auto;padding:22px}h1{font-size:22px;margin:0 0 4px}.muted{color:#5b6e7a}.cards{display:flex;gap:14px;margin:14px 0}.cards div{flex:1;background:#fff;border:1px solid #d5dde1;border-radius:8px;padding:10px 14px}.cards b{display:block;font-size:22px}.stage{background:#fff;border:1px solid #d5dde1;border-radius:8px;padding:10px}svg{width:100%;height:auto;display:block}.legend{display:flex;gap:18px;flex-wrap:wrap;margin:10px 0;font-size:13px}.key{display:inline-block;width:18px;height:4px;vertical-align:middle;margin-right:6px}table{width:100%;border-collapse:collapse;background:#fff;font-size:13px}td,th{padding:5px 8px;border-bottom:1px solid #e4eaed;text-align:right}td:first-child,th:first-child{text-align:left}.note{font-size:12px;color:#5b6e7a;margin-top:10px}</style>
<main><h1>自研布线预览 · ${esc(m.name)}</h1><div class="muted">线宽 信号 ${rt.trackWidth} / 电源 ${rt.powerWidth??rt.trackWidth} mm · 间距 ${rt.clearance} mm · 过孔 ${rt.viaDiameter}/${rt.viaDrill} mm · 栅格 ${rt.pitch} mm · 仅两层</div>
<div class="cards"><div><b>${rt.links-rt.missed}/${rt.links}</b>已连通</div><div><b>${rt.missed}</b>未连通</div><div><b>${rt.viaCount}</b>过孔</div><div><b>${rt.mm.toFixed(1)}</b>走线长度 mm</div><div><b>${(rt.tracks||[]).length}</b>走线线段</div></div>
<div class="legend"><span><i class="key" style="background:#ef6c24"></i>顶层走线</span><span><i class="key" style="background:#2f8fe6"></i>底层走线</span><span><i class="key" style="background:#2b9c7a;border-radius:50%;width:10px;height:10px"></i>过孔</span><span><i class="key" style="background:#d8a63a;border-radius:50%;width:10px;height:10px"></i>焊盘</span><span><i class="key" style="background:#c63c3c"></i>未连通飞线</span></div>
<div class="stage"><svg viewBox="0 0 ${W+pad*2} ${Hh+pad*2}" xmlns="http://www.w3.org/2000/svg">${paths.join('')}</svg></div>
<h3>各网络布线结果</h3><table><thead><tr><th>网络</th><th>连接</th><th>未连通</th><th>长度 mm</th><th>过孔</th><th>线宽 mm</th></tr></thead><tbody>${nets}</tbody></table>
<div class="note">未连通：${esc(fail)}。几何间距自检问题：${(rt.issues||[]).length} 项。此为本地网格模型（焊盘按半径 ${rt.padRadius} mm 圆近似、线宽/间距/过孔按规则建模）的布线结果，写入后仍需以嘉立创原生 DRC 为准。</div></main></html>`
}
export function routePreview(plan){return routeView(plan)}
