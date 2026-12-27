import assert from "node:assert/strict";

export async function checkToasts({go, run, wait, click, pause, screen, viewport, preload, fill}) {
  const value = async expression => (await run(expression)).value;
  const tip = (text) => wait("!!Array.from(document.querySelectorAll('.toast')).find(t=>t.textContent.includes("+JSON.stringify(text)+"))");
  const noTip = () => wait("!document.querySelector('.toast')");
  const fit = async () => {
    await pause(240);
    assert.ok(await value(`(() => {
      const t = document.querySelector(".toast");
      const b = t.getBoundingClientRect();
      const close = t.querySelector(".toast-close").getBoundingClientRect();
      return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight &&
        t.contains(document.elementFromPoint(close.x + close.width / 2, close.y + close.height / 2)) &&
        document.documentElement.scrollWidth <= innerWidth;
    })()`), "toast outside the visible viewport or behind modal");
  };
  await go("/prepara/film?nuova=1");
  await wait("typeof document.querySelector('#pick-film')?.onclick==='function'");
  await click(".stepper a[href='/prepara/intervallo']");
  await tip("Scegli il film da proiettare");
  assert.equal(await value("location.pathname"), "/prepara/film");
  await click(".toast-close");
  for (const [width,height] of [[1210,680],[375,720],[320,620]]) {
    await viewport(width,height);
    await pause(150);
    await run("window.scrollTo(0,document.documentElement.scrollHeight)");
    await pause(150);
    const y = await value("scrollY");
    assert.ok(y>0);
    await click("#next");
    await tip("Scegli il film da proiettare");
    await click("#next");
    await fit();
    assert.equal(await value("scrollY"),y);
    await screen("film-toast-"+width);
    assert.equal(await value("document.querySelectorAll('.toast').length"), 1);
    assert.equal(await value("!!document.querySelector('#notice')"), false);
    assert.equal(await value("!!document.querySelector('.toast [role=alert]')"), true);
    assert.ok(await value(`(()=>{const t=document.querySelector('.toast').getBoundingClientRect(),
        n=document.querySelector('#next').getBoundingClientRect();return t.bottom<=n.top || t.top>=n.bottom || t.left>=n.right || t.right<=n.left;})()`), "toast overlaps Continue at "+width);
    if (width!==320) await click(".toast-close");
  }
  await click(".toast-body");
  await wait("!!document.querySelector('#dialog[open] #asset-picker')");
  await click("#new-asset");
  await click(".network-choice summary");
  await click("#root-form button");
  await tip("Inserisci il percorso");
  await fit();
  await click(".toast-body");
  await wait("document.activeElement.id==='root-path'");
  await fill("#root-path","relativo");
  await click("#root-form button");
  await tip("percorso assoluto");
  await fit();
  await screen("toast-dialog");
  await run(`import('/static/core.js').then(({toast})=>toast("Connessione sospesa", {key:"connection", timeout:0}))`);
  await click("#dismiss");
  await wait("!!document.querySelector('#dialog[open] #asset-picker')");
  await wait("!!document.querySelector('body > .toast-stack')");
  await tip("Connessione sospesa");
  await run(`import('/static/core.js').then(({dismissToast})=>dismissToast("connection"))`);
  await noTip();
  await click("#dismiss");
  await wait("!document.querySelector('dialog[open]')");
  await click("#save-draft");
  await wait("location.pathname==='/progetti'");
  await tip("Bozza salvata.");
  await fit();
  await screen("toast-success");
  await click(".toast-close");
  await viewport(1250,800);
  await go("/postazione");
  await wait("document.querySelector('#engine-card')?.dataset.status==='ready'");
  await run("window.scrollTo(0,document.documentElement.scrollHeight)");
  await fill("#courtesy","");
  await click("#save-sound");
  await tip("Inserisci il messaggio");
  await fill("#courtesy","Tra poco si riparte");
  await noTip();
  await click("#save-sound");
  await tip("Impostazioni della sala salvate.");
  await fit();
  await screen("toast-station");
  await click(".toast-close");
  await run(`import('/static/core.js').then(({toast})=>toast("<b>test</b>",{timeout:500}))`);
  await wait("document.querySelector('.toast')?.textContent.includes('<b>test</b>')");
  assert.equal(await value("!!document.querySelector('.toast b')"),false);
  await run("document.querySelector('.toast-close').focus({preventScroll:true})");
  assert.equal(await value("document.activeElement.matches('.toast-close')"),true);
  await pause(750);
  assert.equal(await value("!!document.querySelector('.toast')"), true, "Toast closed during keyboard navigation");
  await run("document.activeElement.blur()");
  await noTip();

  await viewport(320,620);
  await run(`import('/static/core.js').then(({toast})=>{
    document.documentElement.dataset.theme="notte";
    toast("Aggiornamento disponibile", {key:"update",type:"update"});
    toast("Errore di lettura. " + "Documento".repeat(90), {type:"error"});
  })`);
  await fit();
  await screen("toast-long");
  assert.equal(await value(`[...document.querySelectorAll(".toast")].every(t=>{
    const b=t.getBoundingClientRect(), c=t.querySelector(".toast-copy").getBoundingClientRect();
    return b.top>=0 && b.bottom<=innerHeight && c.bottom<=b.bottom && c.right<=b.right && c.top>=b.top;
  })`),true,"Long messages must stay inside the card and the viewport");
  assert.ok(await value(`(()=>{const t=document.querySelector(".toast:last-child .toast-copy");
    t.scrollTop=100;return t.scrollTop>0;})()`),"Long messages must scroll independently");
  await preload(()=>{
    const request = window.fetch;
    window.fetch=(url,options)=>{
      if(url==="/api/status" && window.failStatus) return Promise.reject(new TypeError("disconnected"));
      return request(url,options);
    };
  });
  await go("/");
  await wait("document.querySelectorAll('.widget').length===3");
  await run("window.failStatus=true");
  await tip("Regia non raggiungibile");
  await pause(1800);
  assert.equal(await value("document.querySelectorAll('.toast').length"),1);
  await click(".toast-close");
  await pause(1150);
  await noTip();
  await run("window.failStatus=false");
  await pause(1200);
  await run("window.failStatus=true");
  await tip("Regia non raggiungibile");
  await run("window.failStatus=false");
  await noTip();
}
