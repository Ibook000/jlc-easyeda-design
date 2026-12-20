import {wirePlan} from './wires.mjs'
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const ink='#183453',green='#077559'
const text=(x,y,s,size=14,color=ink,bold=500,anchor='start')=>
  '<text x="'+x+'" y="'+y+'" fill="'+color+'" font-size="'+size+'" font-weight="'+bold+'" text-anchor="'+anchor+'">'+esc(s)+'</text>'
const path=(d,color=ink,width=2.2)=>'<path d="'+d+'" fill="none" stroke="'+color+'" stroke-width="'+width+'" stroke-linecap="round" stroke-linejoin="round"/>'
const rect=(x,y,w,h,fill,stroke='none',r=0)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'" stroke="'+stroke+'"/>'
function symbol(p,pos,g){
  const {ref,symbol:k}=p,{x,y}=pos
  let svg='',box,pins=Object.create(null)
  if(k==='header'&&p.pins.length===2){
    const sign=x>g.x+g.w/2?-1:1
    svg+=rect(-21,-42,42,84,'#f2f6fa',ink,2)
    for(const [i,n] of p.pins.entries()){
      const yy=i?22:-22
      svg+=path('M0 '+yy+'h'+sign*43)+rect(-4,yy-4,8,8,ink)
      svg+=text(-sign*11,yy+4,n,11,ink,600,'middle')
      pins[n]=[x+sign*43,y+yy]
    }
    box=[x-43,y-42,x+43,y+42]
    svg+=text(0,-55,ref,16,ink,700,'middle')+text(0,66,p.value,13,'#435f73',500,'middle')
  }else if(['capacitor','led','resistor','diode'].includes(k)){
    const diode=k==='led'||k==='diode'
    pins[p.pins[diode?1:0]]=[x,y-38];pins[p.pins[diode?0:1]]=[x,y+38]
    box=[x-18,y-38,x+18,y+38]
    if(k==='capacitor')svg+=path('M0 -38V-5 M-17 -5H17 M-17 5H17 M0 5V38')
    else if(k==='resistor')svg+=path('M0 -38V-21 M-8 -21H8V21H-8Z M0 21V38')
    else{
      svg+=path('M0 -38V-13 M-14 -13H14L0 13Z M-14 13H14 M0 13V38')
      if(k==='led')svg+=path('M-17 -5l-13 -13m0 6v-6h6 M-19 7l-13 -13m0 6v-6h6',green,1.8)
      svg+=text(-11,-22,'A',10,'#587288',600,'middle')+text(-11,29,'K',10,'#587288',600,'middle')
    }
    svg+=text(24,-3,ref,16,ink,700)+text(24,16,p.value,13,'#435f73')
  }else{
    const half=Math.ceil(p.pins.length/2),hh=Math.max(32,(half+1)*10)
    box=[x-54,y-hh,x+54,y+hh]
    svg+=rect(-36,-hh,72,hh*2,'#f4f8fa',ink)+text(0,-hh-10,ref,14,ink,700,'middle')
    for(const [i,n] of p.pins.entries()){
      const yy=-hh+20*(1+i%half),z=i<half?-1:1
      pins[n]=[x+54*z,y+yy]
      svg+=path('M'+36*z+' '+yy+'h'+18*z)+text(z*22,yy+4,n,10,ink,500,'middle')
    }
  }
  return {ref,box,pins,svg:'<g transform="translate('+x+' '+y+')"><title>'+esc(ref+' · '+p.mpn+' · '+p.package)+'</title>'+svg+'</g>'}
}
export function picture({bom,sheet}){
  const w=Math.max(790,sheet.width+80),h=sheet.height+194
  const symbols=sheet.items.map(t=>symbol(bom.parts.find(p=>p.ref===t.ref),t,sheet.groups[t.group]))
  let wires=[],warning=''
  try{wires=wirePlan(sheet,symbols)}catch(e){warning=e.message}
  let s='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" width="'+w+'" height="'+h+'" font-family="Noto Sans CJK SC,Microsoft YaHei,sans-serif" role="img"><title>'+esc(bom.title)+'</title>'
  s+=rect(0,0,w,h,'#fff')+rect(0,0,w,5,green)
  s+=text(40,37,'JLC   /   DESIGN     +     SCH',12,green,700)+text(40,77,bom.title,26,ink,700)
  s+=text(w-40,36,bom.fixture?'离线示例   /   模拟器件':'原理图草稿   /   示意符号',13,'#527184',500,'end')
  s+=text(w-40,75,bom.parts.length+' 个器件     ·     '+Object.keys(sheet.nets).length+' 个网络',15,ink,600,'end')
  s+='<g transform="translate('+((w-sheet.width)/2)+' 105)">'
  for(const [i,g] of sheet.groups.entries()){
    s+=rect(g.x,g.y,g.w,g.h,'#fcfdfd','#bdcdd4',6)
    s+=rect(g.x+1,g.y+1,g.w-2,39,'#edf4f4','none',5)
    s+=text(g.x+16,g.y+26,String(i+1).padStart(2,'0'),14,green,700)+text(g.x+51,g.y+26,g.name,15,ink,700)
  }
  const marks=new Set()
  for(const t of wires){
    const p=t.path,wire=p.map((a,i)=>(i?'L':'M')+a.join(' ')).join(' ')
    s+=path(wire,green,2)
    const seg=p.slice(1).map((q,i)=>[p[i],q]).sort(([a,b],[c,d])=>Math.abs(d[0]-c[0])-Math.abs(b[0]-a[0]))[0]
    const [a,b]=seg,row=Math.abs(a[0]-b[0])>48
    const x=row?(a[0]+b[0])/2:a[0]+9,y=row?a[1]-7:(a[1]+b[1])/2+4
    const key=t.net+' '+x+' '+y
    if(!marks.has(key))s+=text(x,y,t.net,12,green,700,row?'middle':'start')
    marks.add(key)
  }
  for(const sym of symbols){
    s+=sym.svg
    for(const [pin,point] of Object.entries(sym.pins))if(sheet.pins[sym.ref][pin]===null)
      s+=path('M'+(point[0]-4)+' '+(point[1]-4)+'l8 8m0 -8l-8 8','#a5472c',1.5)
  }
  s+='</g>'
  s+=path('M40 '+(h-59)+'H'+(w-40),'#cfdbde',1)
  s+=text(40,h-27,warning?'未生成示意连线 · '+warning:'同名网络相连。符号和方向仅供预排，实际引脚以编辑器回读为准。',13,warning?'#963e22':'#49657a')
  s+=text(w-40,h-27,'SCH    /    01',13,green,700,'end')
  return {svg:s+'</svg>',wires,warning}
}
