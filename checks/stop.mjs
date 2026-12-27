import assert from "node:assert/strict";

// A paused projection in a disposable profile. Intercept every control
// request so this test never opens a projection window.
function slowStop() {
  const original = window.fetch;
  window.stops = 0;
  window.losses = 0;
  window.polls = 0;
  window.hiddenForTest = false;
  Object.defineProperty(document, "hidden", {get: () => window.hiddenForTest});
  window.visibility = hidden => {
    window.hiddenForTest = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.matches?.(".toast[data-type=error]")) window.losses++;
      }
    }
  }).observe(document, {subtree:true, childList:true});
  window.fetch = async (path, init) => {
    if (path === "/api/control") {
      const c = JSON.parse(init.body);
      if (c.Command !== "stop") throw Error("Unexpected command");
      window.stops++;
      await new Promise(resolve => {window.finish = resolve});
      window.stopped = true;
      return Response.json({ok:true,live:window.idle});
    }
    if (path !== "/api/status") return original(path, init);
    window.polls++;
    if (window.unreachable) throw new TypeError("disconnected");
    const body = await (await original(path, init)).json();
    if (window.stopped) return Response.json(body);
    window.idle = structuredClone(body.live);
    window.idle.Version++;
    window.idle.Sequence++;
    Object.assign(body.live, {Protected:true,SessionID:"paused",DurationMS:18000});
    Object.assign(body.live.state, {Phase:"first",Paused:true,Position:2});
    body.state = body.live.state;
    if (window.block) {
      await new Promise(resolve => {window.release = resolve});
    }
    if (window.closing) body.live.Finishing = true;
    return Response.json(body);
  };
}

export async function checkStop({go,run,wait,click,pause,screen,viewport,preload}) {
  await go("/diretta");
  await run('fetch("/api/studio/demo",{method:"POST",headers:{"X-Intervallo":"1","Content-Type":"application/json"},body:"{}"}).then(r=>r.json())');
  await preload(slowStop);
  await viewport(390,844);
  await go("/diretta");
  await wait("document.querySelector('#phase')?.textContent==='Film in pausa'");
  // Another operator started closing. A status update alone must suspend
  // transport, including when the phase and version are still unchanged.
  await run("window.closing=true");
  await wait("document.querySelector('[data-command=play]').disabled && document.querySelector('#freshness').textContent.includes('Chiusura')");
  await run("window.closing=false");
  await wait("!document.querySelector('[data-command=play]').disabled");
  await click("#advanced summary");
  await click("[data-command=stop]");
  await wait("document.activeElement.id==='no'");
  await run("window.block=true");
  await wait("!!window.release");
  await click("#yes");
  await wait("window.stops===1");
  // Deliberately exceed the old four-second freshness threshold.
  await pause(5200);
  await screen("arresto-in-corso");
  assert.equal((await run("window.losses")).value,0,"slow stop reported as offline");
  await wait("document.querySelector('[data-command=stop]').disabled && document.querySelector('#freshness').textContent.includes('Chiusura')");
  await run("window.closing=true;window.block=false;window.release()");
  await pause(1100);
  await run("window.finish()");
  await wait("document.querySelector('[data-command=start]')?.disabled===false");
  assert.equal((await run("window.stops")).value,1);
  // A background tab may wake after its previous poll expired.
  await run("window.visibility(true);window.backgroundPolls=window.polls");
  await pause(5100);
  assert.equal((await run("window.backgroundPolls===window.polls")).value,true);
  await run("window.visibility(false)");
  await wait("document.querySelector('[data-command=start]')?.disabled===false");
  assert.equal((await run("window.losses")).value,0,"resume reported as offline");
  await run("window.unreachable=true;window.dispatchEvent(new Event('offline'))");
  await wait("window.losses===1 && document.querySelector('[data-command=start]').disabled && !!document.querySelector('#room-strip.lost')");
  await run("window.unreachable=false;window.dispatchEvent(new Event('online'))");
  await wait("!document.querySelector('[data-command=start]').disabled && !document.querySelector('.toast[data-type=error]')");
  // A failed status request must lock the remote even when the browser
  // itself stays online. It must also recover without a navigation.
  await run("window.unreachable=true");
  await wait("window.losses===2 && document.querySelector('[data-command=start]').disabled && !!document.querySelector('#room-strip.lost')");
  await run("window.unreachable=false");
  await wait("!document.querySelector('[data-command=start]').disabled && !document.querySelector('.toast[data-type=error]')");
  console.log("Arresto lento, ritorno dalla scheda in pausa, perdita e ripristino del collegamento OK.");
}
