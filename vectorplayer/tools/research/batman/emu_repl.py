# Long-lived emulator session driven through a FIFO.  Commands (one per line) in /tmp/emu_cmd:
#   js <expr>              evaluate JS in the emulator page, print the result
#   sh <retroshell cmd>    run a RetroShell command, print the new console text
#   shot <png>             screenshot of the page
#   save <file> <addr> <len>   write emulator memory (readBytes) to a file
#   sleep <s>              wait (emulator keeps running)
#   quit
import sys, time, json, base64, os
from playwright.sync_api import sync_playwright
CFG=sys.argv[1].replace(';','\n'); DISKS=sys.argv[2:]
FIFO='/tmp/emu_cmd'; OUT='/tmp/emu_out.txt'
if not os.path.exists(FIFO): os.mkfifo(FIFO)
out=open(OUT,'w',buffering=1)
def log(*a): out.write(' '.join(str(x) for x in a)+'\n')
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox'])
    pg=b.new_page(viewport={'width':900,'height':700})
    pg.goto('http://127.0.0.1:5173/emu/index.html#'+json.dumps({'AROS':True,'navbar':False}))
    t0=time.time()
    while time.time()-t0<90:
        if pg.evaluate("()=>!!(window.vAmigaHook&&window.wasm_loadfile&&window.wasm_configure_multi&&window.Module&&window.Module._wasm_hook_chip_size&&window.Module._wasm_hook_chip_size()>0&&window.wasm_retro_shell)"): break
        time.sleep(0.5)
    log('configure', repr(pg.evaluate("(c)=>window.wasm_configure_multi(c)", CFG)))
    for i,path in enumerate(DISKS):
        data=base64.b64encode(open(path,'rb').read()).decode()
        pg.evaluate("([d,n,dr])=>{const b=Uint8Array.from(atob(d),c=>c.charCodeAt(0)); window.wasm_loadfile(n,b,dr);}", [data, os.path.basename(path), i])
    log('READY'); seen=''
    while True:
        with open(FIFO) as f: lines=f.read().splitlines()
        for line in lines:
            if not line.strip(): continue
            cmd,_,arg=line.partition(' ')
            log('>>>', line)
            try:
                if cmd=='js': log(pg.evaluate("(c)=>{const r=eval(c); return typeof r==='object'?JSON.stringify(r):String(r)}", arg))
                elif cmd=='sh':
                    pg.evaluate("(c)=>window.wasm_retro_shell(c)", arg); time.sleep(0.3)
                    txt=pg.evaluate("()=>window.wasm_retro_shell_get_text()")
                    new=txt[len(seen):] if txt.startswith(seen) else txt
                    seen=txt; log(new)
                elif cmd=='shot': pg.screenshot(path=arg); log('ok')
                elif cmd=='save':
                    fn,a,n=arg.split(); a=int(a,0); n=int(n,0)
                    arr=pg.evaluate("([a,n])=>Array.from(window.vAmigaHook.readBytes(a,n))",[a,n])
                    open(fn,'wb').write(bytes(arr)); log('saved',len(arr))
                elif cmd=='snap':
                    b64=pg.evaluate("""()=>{const i=JSON.parse(window.wasm_take_user_snapshot()); const u=window.Module.HEAPU8.subarray(i.address,i.address+i.size); let s=''; for(let k=0;k<u.length;k+=32768) s+=String.fromCharCode.apply(null,u.subarray(k,k+32768)); window.wasm_delete_user_snapshot(); return btoa(s);}""")
                    open(arg,'wb').write(base64.b64decode(b64)); log('snap', len(b64)*3//4)
                elif cmd=='load':
                    data=base64.b64encode(open(arg,'rb').read()).decode()
                    pg.evaluate("(d)=>{const b=Uint8Array.from(atob(d),c=>c.charCodeAt(0)); window.wasm_loadfile('key.vamiga',b);}", data); log('loaded')
                elif cmd=='survey':
                    # survey <dir> <interval_s> <count> <snap_every>
                    d,iv,n,se=arg.split(); iv=float(iv); n=int(n); se=int(se); os.makedirs(d,exist_ok=True)
                    pg.evaluate("()=>{window.__fc=window.__fc||0; if(!window.__un) window.__un=window.vAmigaHook.onFrame(()=>window.__fc++);}")
                    for k in range(n):
                        t=time.time(); fc=pg.evaluate("()=>window.__fc")
                        pg.screenshot(path=f'{d}/v{k:03d}_f{fc:06d}.png')
                        if se and k%se==0:
                            b64=pg.evaluate("""()=>{const i=JSON.parse(window.wasm_take_user_snapshot()); const u=window.Module.HEAPU8.subarray(i.address,i.address+i.size); let s=''; for(let k=0;k<u.length;k+=32768) s+=String.fromCharCode.apply(null,u.subarray(k,k+32768)); window.wasm_delete_user_snapshot(); return btoa(s);}""")
                            open(f'{d}/k{k:03d}_f{fc:06d}.vamiga','wb').write(base64.b64decode(b64))
                        dt=iv-(time.time()-t)
                        if dt>0: time.sleep(dt)
                    log('survey done', n)
                elif cmd=='sleep': time.sleep(float(arg)); log('ok')
                elif cmd=='quit': log('BYE'); b.close(); sys.exit(0)
                else: log('?')
            except Exception as e: log('ERR', str(e)[:500])
        log('<<<DONE')
