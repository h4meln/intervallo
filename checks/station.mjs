import assert from "node:assert/strict";
export async function checkStation({go, run, wait, click, pause, screen, viewport, preload}) {
  const value = async expression => (await run(expression)).value;
  const fit = async () => assert.equal(await value("document.documentElement.scrollWidth <= innerWidth"),true);
  const position = selector => value(`document.querySelector('${selector}').getBoundingClientRect().top`);
  await go("/postazione");
  await viewport(1440,1000);
  await wait("document.querySelector('#engine-card')?.dataset.status==='ready'");
  await wait("document.querySelector('#update-card')?.dataset.status!=='loading'",15000);
  console.log("Risposta reale",await value("document.querySelector('#update-card').innerText"));
  await wait("document.querySelector('#sound-config').offsetHeight>0");
  assert.equal(await position(".station-service"),await position(".station-pair"));
  assert.equal(await position(".station-display"),await position("#sound-config"));
  assert.equal(await value(`(() => {
    const titles = document.querySelectorAll("#sound-config .setting-title, .station-display .setting-title");
    const values = Array.from(titles, element => {
      const title = getComputedStyle(element.querySelector("h2"));
      const tile = getComputedStyle(element.querySelector(".tile-icon"));
      return [title.fontSize, title.fontWeight, tile.width, tile.height, tile.backgroundColor, getComputedStyle(element).gap].join(" ");
    });
    return titles.length === 5 && new Set(values).size === 1;
  })()`),true);
  await screen("station-top");
  await click("#verify-engine");
  await wait("document.querySelector('#engine').textContent.includes('Video di prova letto')");
  await wait("document.querySelector('.toast[data-type=success]')?.textContent.includes('Motore pronto')");
  await run("window.scrollTo(0,document.documentElement.scrollHeight)");
  await pause(250);
  await screen("station-output");
  await fit();
  await preload(()=>{
    const request=window.fetch;
    window.testCalls = [];
    window.fetch=async (url,options)=>{
      if(url==="/api/updates"){
        window.testCalls.push(JSON.parse(options.body).manual);
        const release=window.offline ? {Problem:"GitHub non raggiungibile. Controlla la connessione e riprova."} :
          {Latest:"0.14.0",Available:true,Page:"https://github.com/h4meln/intervallo/releases/tag/v0.14.0",
            Download:"https://github.com/h4meln/intervallo/releases/download/v0.14.0/Intervallo.exe"};
        return Response.json({release,quiet:window.quiet || false});
      }
      if(url==="/api/studio/engine") return Response.json({ready:false,detail:"Installa VLC 3 a 64 bit sul PC di proiezione."});
      return request(url, options);
    };
  });
  await go("/");
  await wait("!!document.querySelector('#update-toast')");
  await screen("station-toast");
  await click("#update-toast a");
  await wait("location.hash==='#aggiornamenti' && document.querySelector('#update-card')?.dataset.status==='new'");
  await wait("document.activeElement.id==='aggiornamenti'");
  assert.equal(await value("document.querySelector('#get-vlc').hidden"),false);
  assert.equal(await value("document.querySelector('#download-update').href"),"https://github.com/h4meln/intervallo/releases/download/v0.14.0/Intervallo.exe");
  assert.equal(await value("document.querySelector('#engine-card').dataset.status"),"error");
  await screen("station-new");
  for (const width of [390,320]) {
    await viewport(width,850);
    await run("document.documentElement.dataset.theme='notte';document.querySelector('.engine-check').scrollIntoView()");
    await pause(280);
    await fit();
    await screen("station-mobile-"+width);
  }
  await run("window.offline=true");
  await click("#check-updates");
  await wait("document.querySelector('#update-card').dataset.status==='error'");
  await wait("document.querySelector('.toast[data-type=error]')?.textContent.includes('GitHub non raggiungibile')");
  assert.equal(await value("document.querySelector('#download-update').hidden"),true);
  assert.equal(await value("window.testCalls.at(-1)"),true);
  await run("window.offline=false");
  await click("#check-updates");
  await wait("document.querySelector('#update-card').dataset.status==='new'");
  await wait("document.querySelector('.toast[data-type=update]')?.textContent.includes('0.14.0')");
  await go("/");
  await wait("window.testCalls.length>0");
  await pause(200);
  assert.equal(await value("!!document.querySelector('#update-toast')"),false);
}
