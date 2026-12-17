# Boot Batman Rises in vAmigaWeb (the ASCO emu page), screenshots + memory dumps over time.
import sys, time, json, base64
from playwright.sync_api import sync_playwright
D1='/mnt/user-data/uploads/c5670802-Batman_Rises_v2_disk1.adf'; D2='/mnt/user-data/uploads/d857c5aa-Batman_Rises_v2_disk2.adf'
dur=int(sys.argv[1]) if len(sys.argv)>1 else 180; step=float(sys.argv[2]) if len(sys.argv)>2 else 5
CFG=sys.argv[4].replace(";","\n") if len(sys.argv)>4 else None
dumps=[float(x) for x in sys.argv[3].split(',') if x] if len(sys.argv)>3 else []
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
    pg=b.new_page(viewport={'width':900,'height':700})
    pg.goto('http://127.0.0.1:5173/emu/index.html#'+json.dumps({'AROS':True,'navbar':False}))
    t0=time.time()
    while time.time()-t0<90:
        ok=pg.evaluate("()=>!!(window.vAmigaHook&&window.Module&&window.Module._wasm_hook_chip_size&&window.Module._wasm_hook_chip_size()>0&&window.wasm_loadfile&&window.wasm_configure_multi)")
        if ok: break
        time.sleep(0.5)
    cfg=CFG or "AGNUS_REVISION=ECS_1MB\nDENISE_REVISION=OCS\nCHIP_RAM=1024\nSLOW_RAM=0\nFAST_RAM=0\nCPU_REVISION=0\nCPU_OVERCLOCKING=0\nMEM_BANKMAP=A500"
    print('configure:', pg.evaluate("(c)=>window.wasm_configure_multi(c)", cfg))
    for path,drive in ((D1,0),(D2,1)):
        data=base64.b64encode(open(path,'rb').read()).decode()
        pg.evaluate("([d,n,dr])=>{const b=Uint8Array.from(atob(d),c=>c.charCodeAt(0)); window.wasm_loadfile(n,b,dr);}", [data, f'batman_d{drive+1}.adf', drive])
    print('disks in'); start=time.time(); k=0; di=0
    while time.time()-start<dur:
        t=time.time()-start
        pg.screenshot(path=f'/home/claude/batman/s{k:03d}.png'); k+=1
        while di<len(dumps) and t>=dumps[di]:
            for name,fn in (('chip','chip'),('slow','slow')):
                arr=pg.evaluate(f"()=>Array.from(window.vAmigaHook.{fn}())")
                open(f'/home/claude/batman/{name}_{int(dumps[di])}.bin','wb').write(bytes(arr))
            print('dump at',int(t),'s'); di+=1
        time.sleep(step)
    print('screens',k, 'debug:', pg.evaluate("()=>{try{return window.vAmigaHook.debug().slice(0,300)}catch(e){return String(e)}}"))
    b.close()
