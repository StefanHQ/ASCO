import sys, time, json, base64
from playwright.sync_api import sync_playwright
cfg=sys.argv[1].replace(';','\n')
D1='/mnt/user-data/uploads/c5670802-Batman_Rises_v2_disk1.adf'; D2='/mnt/user-data/uploads/d857c5aa-Batman_Rises_v2_disk2.adf'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox'])
    pg=b.new_page(viewport={'width':900,'height':700})
    pg.goto('http://127.0.0.1:5173/emu/index.html#'+json.dumps({'AROS':True,'navbar':False}))
    t0=time.time()
    while time.time()-t0<90:
        if pg.evaluate("()=>!!(window.vAmigaHook&&window.wasm_loadfile&&window.wasm_configure_multi&&window.Module&&window.Module._wasm_hook_chip_size&&window.Module._wasm_hook_chip_size()>0)"): break
        time.sleep(0.5)
    print('configure ->', repr(pg.evaluate("(c)=>window.wasm_configure_multi(c)", cfg)))
    for k in ['CHIP_RAM','SLOW_RAM','FAST_RAM','AGNUS_REVISION','DENISE_REVISION','MEM_BANKMAP']:
        print(k, pg.evaluate(f"()=>{{try{{return window.wasm_get_config_item('{k}')}}catch(e){{return 'ERR '+e}}}}"))
    print('chip size', pg.evaluate("()=>window.Module._wasm_hook_chip_size()"), 'slow', pg.evaluate("()=>{try{return window.vAmigaHook.slow().length}catch(e){return String(e)}}"))
    b.close()
