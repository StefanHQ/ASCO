# The animated layer export against the real emulator (run with the dev server on port 5199 and public/emu in place):
# paint keys -> keys file -> copper per line, compared pixel by pixel with the paint drawing at several frames.
import time, json, sys
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required']); ctx = b.new_context(viewport={'width': 1500, 'height': 950}); pg = ctx.new_page()
    errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:5199/07-paint.html')
    pg.evaluate("Promise.all([import('/paint/pstore.ts'),import('/paint/project.ts'),import('/paint/engine.ts'),import('/paint/sceneio.ts'),import('/paint/pdoc.ts'),import('/paint/pexport.ts')]).then(([P,Pr,E,S,D,X])=>{window.P=P;window.Pr=Pr;window.E=E;window.S=S;window.D=D;window.X=X})")
    t0=time.time()
    while time.time()-t0 < 240:
        st = pg.evaluate("window.E ? E.ui.status + '|' + E.ui.running : 'loading'")
        if 'true' in st: break
        time.sleep(2)
    print('emulator:', st, 'after', int(time.time()-t0), 's')
    pg.evaluate("""(async()=>{const r=await navigator.storage.getDirectory(); for await (const h of r.values()) await r.removeEntry(h.name,{recursive:true});
      const d=await r.getDirectoryHandle('e1',{create:true}); await Pr.openDir(d);
      P.setMode('paint'); await P.newDocument(); P.setDocName('ship');
      P.checkpoint();
      const l=D.newLayer(P.st.doc,'ship',96,64,0,0);
      for (let y=0;y<64;y++) for (let x=0;x<96;x++) l.px[y*96+x]=1+((x*3+y*5+((x>>3)^(y>>3)))%15);
      const k=(t,v,ease='linear')=>({t,v,ease});
      l.tracks={pos:[k(0,[-20,30]),k(99,[250,150])], scale:[k(0,[100,100]),k(50,[100,40]),k(99,[100,200])], skew:[k(0,[0]),k(50,[30]),k(99,[-20])], vis:[k(0,[1],'hold'),k(60,[0],'hold'),k(70,[1],'hold')]};
      P.st.doc.layers.push(l); P.st.doc.length=100; P.changed();
      P.setExport({on:true, unit:l.id, planes:4, from:0, to:15}); await P.saveFile(); P.setMode('demo');})()""")
    pg.wait_for_timeout(800)
    print('export:', pg.evaluate("P.st.msg"))
    print('keys file:', pg.evaluate("Pr.readText('demo/img/ship.keys.json').then(t=>t.slice(0,300))"))
    pg.evaluate("E.replaceScene([], E.defaultPairColours(), 499)")
    pg.evaluate("S.setPicture('demo/img/ship.png', 0, 0)"); pg.wait_for_timeout(1000)
    print('picture', pg.evaluate("JSON.stringify({file:E.picture.file, planes:E.picture.data&&E.picture.data.planes, anim:E.picture.data&&E.picture.data.anim&&{bytes:E.picture.data.anim.lay.bytes,fits:E.picture.data.anim.fits,cop:E.picture.data.anim.copperMax}})"), 'msg', pg.evaluate("S.sc.msg"))
    for t in [0, 1, 17, 33, 50, 65, 75, 99, 140]:
        r = pg.evaluate("""(async t=>{E.seek(t); await new Promise(r=>setTimeout(r,500)); 
          const out=new Uint32Array(320*256); E.seek(t); const ok=E.readPicture(out); if(!ok) return 'no picture';
          const e=X.buildExport(P.st.doc), l=X.exportLayer(P.st.doc), k=X.buildKeys(P.st.doc,l), s=X.animState(k,Math.min(t,k.length-1)), want=X.amigaView(e,s);
          const pal=e.palette.map(c=>[((c>>8)&15)*17,((c>>4)&15)*17,(c&15)*17]);
          let bad=0, first=null;
          for (let i=0;i<out.length;i++){const v=out[i], r=v&255,g=(v>>8)&255,b=(v>>16)&255; let best=0,bd=1e9; pal.forEach((q,j)=>{const d=(q[0]-r)**2+(q[1]-g)**2+(q[2]-b)**2; if(d<bd){bd=d;best=j}}); if(best!==want[i]){bad++; if(!first) first=[i%320,(i/320|0),best,want[i]];}}
          const dt=D.atTime(P.st.doc,Math.min(t,k.length-1)), one={...dt, layers:dt.layers.filter(x=>x.id===l.id)}, page=new Uint32Array(320*256); D.composite(one,page);
          const epal=e.palette.map(c=>D.rgba(c)>>>0); let paintBad=0; for (let i=0;i<page.length;i++) if (page[i]!==epal[want[i]]) paintBad++;
          return JSON.stringify({t, paintBad, s:{x:+s.x.toFixed(1),y:+s.y.toFixed(1),sy:+s.sy.toFixed(1),skew:+s.skew.toFixed(1),vis:s.vis}, bad, first});})(TT)""".replace('TT', str(t)))
        print(r)
        if t in (33, 75):
            pg.screenshot(path='/home/claude/work/e_t%d.png' % t)
    print('errors', errs[:5]); b.close()
