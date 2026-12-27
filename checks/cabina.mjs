import assert from "node:assert/strict";
import fs from "node:fs/promises";

// The actual browser and embedded front end run against a disposable app.
// Never send commands to a real screen in this test.
function simulation(sheet, webm) {
  const request = window.fetch;
  window.calls = [];
  window.clips = 0;
  window.q = selector => document.querySelector(selector);
  window.c = key => q("[data-c="+key+"]");
  window.fetch = async (path,init) => {
    if (path.startsWith("/api/studio/reel?")) {
      if (!sheet || window.noReel) return new Response(null,{status:404});
      return new Response(Uint8Array.from(atob(sheet),x=>x.charCodeAt(0)),{headers:{"Content-Type":"image/jpeg"}});
    }
    if (path.startsWith("/api/studio/clip?")) window.clips++;
    if (path === "/api/control") {
      const action = JSON.parse(init.body);
      calls.push(action);
      const l = window.current, s = l.state;
      l.Sequence++;
      l.Version++;
      if (action.Command === "mute") l.Sound.Mute = !l.Sound.Mute;
      if (action.Command === "volume") l.Sound.Volume = action.Volume;
      if (action.Command === "pause") s.Paused = true;
      if (action.Command === "play") s.Paused = false;
      if (action.Command === "seek") {
        l.PositionMS = action.TargetMS;
        s.Position = Math.floor(l.PositionMS/1000);
        if (action.Cross === "skip") s.Phase = "second";
        if (action.Cross === "break") {
          s.Phase = "segment";
          Object.assign(s,{SegmentIndex:0,Manual:false,Once:false,Remaining:165,Paused:false});
          l.project.Sequence = [{File:"Intervallo.png",Kind:"image",Seconds:300,Advance:"auto"}];
        }
      }
      if (action.Command === "black" || action.Command === "courtesy") {
        l.Mask = action.Command;
        l.ReturnMS = l.PositionMS;
      }
      if (action.Command === "return") l.Mask = "";
      if (window.drop) {
        window.drop = false;
        throw new TypeError("response lost");
      }
      return Response.json({ok:true,live:l});
    }
    if (path !== "/api/status") return request(path,init);
    if (window.lost) throw new TypeError("offline");
    const data = await (await request(path,init)).json();
    if (!window.current) {
      const live = window.current = structuredClone(data.live);
      Object.assign(live,{SessionID:"one",Protected:true,PositionMS:4200,DurationMS:18000,UntilCut:3,Reel:!!sheet});
      Object.assign(live.project,{Name:"Proiezione di prova",Cut:7,CutMillis:0,BreakMode:"programmed"});
      if (webm) live.project.Film = "import/cabina.webm";
      Object.assign(live.appearance,{Room:"Sala principale"});
      Object.assign(live.state,{Phase:"first",Position:4,Paused:false});
      Object.assign(live.Sound,{Mute:false,Volume:65,Courtesy:"La proiezione riprenderà fra poco."});
    }
    const l = window.current;
    return Response.json({...data,live:l,project:l.project,state:l.state});
  };
}
export async function checkCabina({go,run,wait,click,pause,screen,viewport,preload,fill,webmPreview}) {
  await go("/diretta");
  await run('fetch("/api/studio/demo",{method:"POST",headers:{"X-Intervallo":"1","Content-Type":"application/json"},body:"{}"}).then(r=>r.json())');
  const sheet = await fs.readFile(process.env.INTERVALLO_TEST_REEL || "media/sala-pellicola.jpg","base64");
  await preload({toString:()=> "()=>("+simulation.toString()+")("+JSON.stringify(sheet)+","+JSON.stringify(webmPreview)+")"});
  await viewport(1440,1080);
  await go("/diretta");
  await wait("!!q('#cabina') && !q('#cabina').hidden && !c('play').disabled");
  await wait("!q('.frames').classList.contains('plain') && q('#cabina .live canvas').dataset.image?.startsWith('sample')");
  const press = key => click('[data-c='+key+']');
  const value = async e => (await run(e)).value;
  const geometry = () => value(`JSON.stringify(['play','black','notice'].map(k=>{
    const {x,y,width,height} = c(k).getBoundingClientRect();
    return [x,y+scrollY,width,height].map(Math.round)
  }))`);
  async function shot(name) {
    await run("q('#cabina').scrollIntoView({block:'center',behavior:'instant'})");
    await pause(180);
    await screen("cabina-"+name);
    assert.ok(await value("document.documentElement.scrollWidth<=innerWidth"),"overflow "+name);
    assert.equal(await value(`Array.from(q('#cabina').querySelectorAll('button')).filter(b=>{
      const r=b.getBoundingClientRect(), p=q('#cabina').getBoundingClientRect();
      return r.width && (r.left<p.left-1 || r.right>p.right+1 || r.height<40 || r.bottom>p.bottom+1);
    }).map(b=>b.dataset.c || b.textContent).join(',')`),"","unreachable "+name);
  }
  await press("mark");
  for (const [w,h,theme] of [[1440,1080,"carta"],[390,844,"carta"],[320,740,"notte"],[390,844,"notte"],[1440,1080,"notte"],[320,740,"carta"]]) {
    const name = w+"-"+theme;
    await viewport(w,h);
    await run("document.documentElement.dataset.theme="+JSON.stringify(theme));
    if (w===390 && theme==="carta") {
      await run("window.scrollTo(0,0)");
      await pause(250);
      await screen("cabina-telefono");
    }
    await shot(name);
    const before = await geometry();
    await press("seek");
    assert.ok(await value("c('commit').disabled && c('ahead').disabled && c('back').disabled"));
    await fill("#cabina .frames input","6500");
    await press("zoom");
    await click("#cabina [data-d='-1']");
    await wait("q('#cabina .frames input').value==='6400'");
    if (w === 1440 && theme === "carta") {
      if (webmPreview) await wait("q('#cabina .destination canvas').dataset.image==='frame-6.4'",6500);
      else await pause(1000);
      console.log("Destination", await value("q('#cabina .destination canvas').dataset.image"));
    }
    if (w===390 && theme==="notte") {
      await run("window.scrollTo(0,0)");
      await pause(200);
      await screen("cabina-precisione");
    }
    await shot(name+"-ricerca");
    assert.equal(await geometry(),before,"controls moved "+name);
    await press("close");
  }
  assert.equal(await value("calls.length"),0);
  await fill("#live-volume","37");
  await run("q('#live-volume').dispatchEvent(new Event('change',{bubbles:true}))");
  await wait("current.Sound.Volume===37 && !c('mark').disabled");
  await press("mark");
  assert.equal(await value("q('#cabina .frames input').value"),"4200");
  await press("notice");
  await wait("current.Mask==='courtesy' && c('cue').dataset.command==='return' && !c('cue').disabled");
  assert.ok(await value("q('#cabina .editbox').hidden && c('play').disabled && q('#cabina .live .display').textContent==='Messaggio in sala'"));
  await press("cue");
  await click("#yes");
  await wait("!current.Mask && !c('mark').disabled");
  await press("mark");
  await fill("#cabina .units .group:last-child input","63");
  assert.ok(await value("c('commit').disabled"));
  await fill("#cabina .units .group:last-child input","03");
  if (webmPreview) await wait("q('#cabina .destination canvas').dataset.image==='frame-3.2'");
  await press("play");
  await wait("c('play').dataset.command==='play' && !c('mute').disabled");
  if (webmPreview) await wait("q('#cabina .destination canvas').dataset.image==='frame-3.2' && current.state.Paused");
  await press("mute");
  await wait("c('mute').getAttribute('aria-pressed')==='true' && !c('commit').disabled");
  await press("commit");
  await wait("current.PositionMS===3200 && current.state.Paused && !c('seek').disabled");
  await press("mark");
  assert.equal(await value("q('#cabina .frames input').value"),"4200");
  await press("close");
  await press("forget");
  await press("seek");
  await fill("#cabina .frames input","0");
  await press("zoom");
  assert.equal(await value("q('#cabina .frames input').max"),"10000");
  await press("whole");
  await fill("#cabina .frames input","17999");
  await press("zoom");
  assert.equal(await value("q('#cabina .frames input').min"),"7999");
  await press("half");
  assert.equal(await value("q('#cabina .frames input').value"),"9000");
  await viewport(390,844);
  await press("commit");
  await wait("q('#dialog').open && document.activeElement.id==='no'");
  await screen("cabina-stacco");
  await click("#no");
  await fill("#cabina .frames input","7000");
  await press("commit");
  await click("#skip");
  await wait("current.state.Phase==='second' && !c('mark').disabled");
  assert.equal(await value("calls.at(-1).Cross"),"skip");
  await press("mark");
  assert.equal(await value("q('#cabina .frames input').value"),"3200");
  await press("black");
  await wait("c('cue').dataset.command==='return' && !c('cue').disabled");
  await shot("oscura");
  await press("cue");
  await click("#no");
  assert.equal(await value("current.Mask"),"black");
  await press("cue");
  await click("#yes");
  await wait("!current.Mask && !c('seek').disabled");
  await press("stop");
  await wait("document.activeElement.id==='no' && q('#dialog').textContent.includes('desktop')");
  await click("#no");
  await run("current.SessionID='two'; current.PositionMS=3800;current.state.Phase='first';current.state.Paused=false;current.Version++");
  await wait("c('forget').hidden && c('play').dataset.command==='pause'");
  await press("ahead");
  await click("#yes");
  await wait("!!q('[data-command=extend]')");
  assert.equal(await value("calls.at(-1).TargetMS"),13800);
  assert.equal(await value("calls.at(-1).Cross"),"break");
  await shot("intervallo");
  await viewport(320,740);
  await run("current.state.Remaining=5399;current.Version++");
  await wait("q('.cue-time').textContent==='1:29:59'");
  await shot("intervallo-lungo");
  await run("current.state.Phase='first';current.PositionMS=1100;current.Version++;window.noReel=true;current.SessionID='three'");
  await wait("!c('seek').disabled && q('.frames').classList.contains('plain')");
  await press("seek");
  await press("half");
  await press("commit");
  const count = await value("calls.length");
  await run("current.state.Phase='second';current.Version++");
  await wait("q('.editbox').hidden");
  await click("#yes");
  await pause(200);
  assert.equal(await value("calls.length"),count);
  await run("window.lost=true;window.dispatchEvent(new Event('offline'))");
  await wait("c('play').disabled && c('stop').disabled && c('seek').disabled");
  await run("window.lost=false;window.drop=true;window.dispatchEvent(new Event('online'))");
  await wait("!c('play').disabled");
  await press("play");
  await wait("current.state.Paused && !c('play').disabled");
  await pause(900);
  assert.equal(await value("calls.length"),count+1);
  console.log("Cabina OK. 320 / 390 / 1440, both themes, preview, pause, mark, crossing, protection and lost response.");
}
