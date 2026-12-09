import asyncio, sys, json
from playwright.async_api import async_playwright
from PIL import Image
URL=open('url.txt').read().strip().replace('?hl=zh-TW','?hl=zh-TW&gl=tw')
SRC=open(sys.argv[-1] if sys.argv[-1].endswith('.js') else 'rr.js',encoding='utf-8').read(); TOWNS=open('towns.json',encoding='utf-8').read()
def isroute(r,g,b): return b>110 and b-g>70 and b-r>25
def anchor(path):
    im=Image.open(path).convert('RGB'); px=im.load(); best=None
    for y in range(20,470,3):
        for x in range(530,1540,3):
            if isroute(*px[x,y]):
                d=(x-784)**2+(y-245)**2
                if best is None or d<best[0]: best=(d,x,y)
    return best and (best[1],best[2])
def stats(path):
    im=Image.open(path).convert('RGB'); px=im.load(); gb=0; rt=0
    for y in range(0,480,2):
        for x in range(520,1568,2):
            r,g,b=px[x,y]
            if b>215 and r<110 and g<45: gb+=1
            if isroute(r,g,b): rt+=1
    return gb,rt
def blue(path):
    im=Image.open(path).convert('RGB'); w,h=im.size; px=im.load(); b=0; ours=0
    for y in range(0,int(h*0.62),2):
        for x in range(520,w,2):
            r,g,bb=px[x,y]
            if bb>200 and r<120 and g<80: b+=1          # Google 選中路線亮藍紫
            elif bb>120 and r>60 and g<60 and bb-r<110 and r<140: ours+=1  # K2 深紫系
    return b,ours
async def run(name, off, steps):
    async with async_playwright() as p:
        br=await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg=await br.new_page(viewport={'width':1568,'height':778},locale='zh-TW',user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36')
        shim=r"""const __g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,o){if(o&&o.failIfMajorPerformanceCaveat)o=Object.assign({},o,{failIfMajorPerformanceCaveat:false});return __g.call(this,t,o)};
for(const C of [WebGLRenderingContext,window.WebGL2RenderingContext]){if(!C)continue;const gp=C.prototype.getParameter;C.prototype.getParameter=function(x){if(x===0x9246)return "ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)";if(x===0x9245)return "Google Inc. (NVIDIA)";return gp.call(this,x)}}
"""+"""window.__rrOff=%s;window.GM_info={script:{version:'lab'}};const __T=%s;
window.GM_getValue=(k,d)=>{const v=localStorage.getItem('rrdev:'+k);return v==null?d:JSON.parse(v)};
window.GM_setValue=(k,v)=>localStorage.setItem('rrdev:'+k,JSON.stringify(v));
window.GM_registerMenuCommand=()=>{};window.GM_setClipboard=()=>{};window.GM_getResourceText=()=>__T;window.unsafeWindow=window;
window.GM_xmlhttpRequest=o=>{fetch(o.url,{method:o.method||'GET',headers:o.headers,body:o.data}).then(async r=>{const t=await r.text();o.onload&&o.onload({status:r.status,responseText:t,response:t,finalUrl:r.url})}).catch(e=>o.onerror&&o.onerror(e));return{abort(){}}};
"""%(json.dumps(off),json.dumps(TOWNS))
        await pg.add_init_script(shim+SRC)
        await pg.goto(URL.replace('@25.1729,121.7015,17.1z','@22.62,120.30,12z') if off.get('far') else URL,wait_until='domcontentloaded',timeout=60000)
        await pg.wait_for_timeout(9000)
        await pg.evaluate("[...document.querySelectorAll('button')].filter(b=>/旅途中的雨/.test(b.textContent)).forEach(b=>b.click())")
        await pg.wait_for_timeout(9000)
        if off.get('lose'):
            r=await pg.evaluate('''async()=>{const c=[...document.querySelectorAll('canvas')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];const g=c.getContext('webgl');if(!g)return 'nogl';const x=g.getExtension('WEBGL_lose_context');x.loseContext();await new Promise(r=>setTimeout(r,300));x.restoreContext();await new Promise(r=>setTimeout(r,4000));return 'ok '+g.isContextLost()}''')
            print('lose',r,flush=True)
        if off.get('resize'):
            await pg.set_viewport_size({'width':1567,'height':778}); await pg.wait_for_timeout(1500)
            await pg.set_viewport_size({'width':1568,'height':778}); await pg.wait_for_timeout(2500)
        pos=await pg.evaluate("""()=>{const els=[...document.querySelectorAll('*')].filter(e=>e.children.length===0&&/^獅子公園/.test(e.textContent.trim())&&e.getBoundingClientRect().y>480);const r=els[0]&&els[0].getBoundingClientRect();return r?[r.y+r.height/2]:null}""")
        out=[]
        if not pos: out.append('no row')
        else:
            await pg.mouse.click(130,pos[0]); await pg.wait_for_timeout(3500)
            ax,ay=784,245
            await pg.evaluate("__rrRoute.trace(true);__rrRoute.lvDiag(true)")
            for i,d in enumerate(steps):
                f=f'shot_{name}_{i}.png'; await pg.screenshot(path=f)
                pt=anchor(f)
                if pt: ax,ay=pt
                await pg.mouse.move(ax,ay)
                for _ in range(abs(d)):
                    await pg.mouse.wheel(0,-100 if d>0 else 100); await pg.wait_for_timeout(60)
                await pg.wait_for_timeout(2500)
                f=f'shot_{name}_{i}.png'; await pg.screenshot(path=f)
                z=await pg.evaluate("(location.href.match(/,([\\d.]+)z/)||[])[1]")
                info=await pg.evaluate('''()=>{const R=window.__rrRoute;if(!R)return null;const T=(R.trace(true)||[]);const t=T.filter(x=>x[0]==='R');const oRoute=T.filter(x=>x[0]==='o'&&x[1]==='3092/964').length;const lv=R.lvDiag(true)||[];const agg={};t.forEach(x=>{const k=x[1]+'/'+x[4];agg[k]=(agg[k]||0)+1});let neg=0,skipL=0,lvl={};lv.forEach(x=>{neg+=x.neg||0;for(const k in (x.hist||{}))lvl[k]=(lvl[k]||0)+x.hist[k]});const D=R.state.diag;const look=o=>{for(let i=D.length-1;i>=0;i--)if(D[i].off===o)return D[i];return null};const sel=p=>/^(14\\.1\\.88|35\\.3\\.142)\\.255/.test(p||'');const miss=[];const seen=new Set();t.forEach(x=>{const k=x[3]+x[1];if(seen.has(k))return;seen.add(k);const g=look(x[3]);if(!g)return;const sg=(g.groups||[]).filter(q=>sel(q[3]));if(sg.length&&x[1]!=='done')miss.push([x[1],x[3],x[4],g.route,sg.map(q=>q[1]+':'+q[2]).join(','),(g.groups||[]).length,g.take&&g.take.length]);});const pairs={};D.slice(-300).forEach(e=>(e.groups||[]).forEach(q=>{const f=(q[3]||'').split('/')[0].split('.').map(Number);if(f.length===4&&f[2]>150&&f[2]-f[0]>60&&f[2]-f[1]>60){const k=q[3]+'|'+(e.route?'R':'-');pairs[k]=(pairs[k]||0)+q[1]}}));let diff=0,dd=0,kbad=0;lv.forEach(x=>{if(x.diff){diff+=x.diff;dd++} if(x.kSame===false)kbad++});window.__P=window.__P||{};D.forEach(e=>(e.groups||[]).forEach(q=>{const f=(q[3]||'').split('/')[0].split('.').map(Number);if(f.length===4&&f[2]-f[0]>=50&&f[2]-f[1]>=50){const k=q[3];__P[k]=(__P[k]||0)+q[1]}}));let nul=0,nulInRoute=0,nb=0;D.forEach(e=>{const g=e.groups||[];const nn=g.filter(q=>!q[3]).length;if(nn){nb++;nul+=nn;if(e.route)nulInRoute+=nn}});return {}}''')
                out.append((z,)+stats(f)+(info,))
        st=await pg.evaluate("window.__rrRoute&&JSON.stringify({p:__rrRoute.state.patched,b:__rrRoute.state.broken})")
        print(name, st, out, flush=True)
        await br.close()
steps=[6,6,6,6,6,-4,-4,-4,-4,-4,-4,-4,-4]
cfgs={'full':{}, 'noShader':{'shader':1}, 'noRoute':{'route':1}, 'noRedraw':{'redraw':1}, 'noGlow':{'glow':1}, 'noInject':{'inject':1}, 'resize':{'resize':1}, 'far':{'far':1}, 'lose':{'lose':1}}
sel=[a for a in sys.argv[1:] if not a.endswith('.js')] or list(cfgs)
async def main():
    await asyncio.gather(*[run(n,cfgs[n.split('_')[0]],steps) for n in sel])
asyncio.run(main())
