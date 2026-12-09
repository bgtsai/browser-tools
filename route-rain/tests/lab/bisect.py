import asyncio, sys, json
from playwright.async_api import async_playwright
from PIL import Image
URL=open('url.txt').read().strip().replace('?hl=zh-TW','?hl=zh-TW&gl=tw')
SRC=open('rr.js',encoding='utf-8').read(); TOWNS=open('towns.json',encoding='utf-8').read()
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
        await pg.goto(URL,wait_until='domcontentloaded',timeout=60000)
        await pg.wait_for_timeout(9000)
        await pg.evaluate("[...document.querySelectorAll('button')].filter(b=>/旅途中的雨/.test(b.textContent)).forEach(b=>b.click())")
        await pg.wait_for_timeout(9000)
        pos=await pg.evaluate("""()=>{const els=[...document.querySelectorAll('*')].filter(e=>e.children.length===0&&/^獅子公園/.test(e.textContent.trim())&&e.getBoundingClientRect().y>480);const r=els[0]&&els[0].getBoundingClientRect();return r?[r.y+r.height/2]:null}""")
        out=[]
        if not pos: out.append('no row'); 
        else:
            await pg.mouse.click(130,pos[0]); await pg.wait_for_timeout(3500)
            await pg.mouse.move(784,245)
            for i,d in enumerate(steps):
                for _ in range(abs(d)):
                    await pg.mouse.wheel(0,-100 if d>0 else 100); await pg.wait_for_timeout(60)
                await pg.wait_for_timeout(2000)
                f=f'shot_{name}_{i}.png'; await pg.screenshot(path=f)
                z=await pg.evaluate("(location.href.match(/,([\\d.]+)z/)||[])[1]")
                out.append((z,)+blue(f))
        st=await pg.evaluate("window.__rrRoute&&JSON.stringify({p:__rrRoute.state.patched,b:__rrRoute.state.broken})")
        print(name, st, out, flush=True)
        await br.close()
steps=[8,8,8,4,-4,-4,-4,-4,-4,-4]
cfgs={'full':{}, 'noShader':{'shader':1}, 'noRoute':{'route':1}, 'noRedraw':{'redraw':1}, 'noGlow':{'glow':1}, 'noInject':{'inject':1}}
sel=sys.argv[1:] or list(cfgs)
async def main():
    await asyncio.gather(*[run(n,cfgs[n],steps) for n in sel])
asyncio.run(main())
