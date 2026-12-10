# Measures that sprite 7 is lost while the playfield fetches one word early for the fine scroll (DDFSTRT $30).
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
    pg.evaluate("for(let i=0;i<8;i++) E.addSprite()"); pg.wait_for_timeout(500)
    def probe(label):
        r = pg.evaluate("""(()=>{const out=new Uint32Array(320*256); E.seek(10); if(!E.readPicture(out)) return 'no pic';
          const hit=[]; for (const [i,x,y] of [[0,20,200],[6,120,200],[7,220,200]]) { let n=0; for(let yy=y;yy<y+16;yy++) for(let xx=x;xx<x+16;xx++){const v=out[yy*320+xx]; if((v&0xffffff)!==(out[250*320+310]&0xffffff)) n++;} hit.push('spr'+i+':'+n+'px'); }
          return hit.join(' ');})()""")
        print(label, r)
    pg.evaluate("""(()=>{const ss=E.scene.sprites; ss.forEach((s,i)=>E.edit(s.pos,{x:-40,y:-40})); E.edit(ss.find(s=>E.channelOf(s)===0).pos,{x:20,y:200}); E.edit(ss.find(s=>E.channelOf(s)===6).pos,{x:120,y:200}); E.edit(ss.find(s=>E.channelOf(s)===7).pos,{x:220,y:200});})()""")
    pg.wait_for_timeout(500)
    probe('with the scrolling picture:')
    pg.evaluate("S.setPicture(null)"); pg.wait_for_timeout(500)
    pg.evaluate("""(()=>{const ss=E.scene.sprites; E.edit(ss.find(s=>E.channelOf(s)===0).pos,{x:20,y:200}); E.edit(ss.find(s=>E.channelOf(s)===6).pos,{x:120,y:200}); E.edit(ss.find(s=>E.channelOf(s)===7).pos,{x:220,y:200});})()""")
    pg.wait_for_timeout(500)
    probe('without a picture:')
    print('errors', errs[:5]); b.close()
