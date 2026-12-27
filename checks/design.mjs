import assert from "node:assert/strict";
export async function checkDesign({
  go,
  run,
  wait,
  click,
  pause,
  screen,
  viewport,
  preload,
}) {
  const size = async (width, height = 900) => {
    await viewport(width, height);
    await pause(170);
  };
  const see = async (s) => {
    await run(
      `document.querySelector('${s}').scrollIntoView({block:"center"})`,
    );
    await pause(220);
  };
  const fit = async () =>
    assert.ok(
      (await run("document.documentElement.scrollWidth <= innerWidth")).value,
      (await run('location.pathname+" · "+innerWidth')).value,
    );
  const checkSwitch = async (id) => {
    const el = `document.querySelector('#${id}')`;
    await wait(`!!${el}?.getClientRects().length`);
    const before = (await run(el + ".checked")).value;
    for (const checked of [!before, before]) {
      await click("label:has(#" + id + ")");
      await wait(
        `${el}.checked===${checked} && getComputedStyle(${el}.nextElementSibling,"::before").transform==="${checked ? "matrix(1, 0, 0, 1, 20, 0)" : "none"}"`,
      );
    }
  };
  await go("/sale");
  await size(1440, 970);
  await wait("!!document.querySelector('.hall-card img')?.naturalWidth");
  await checkSwitch("sounds");
  await click("#add-room");
  await wait("!document.querySelector('#finder').hidden && document.querySelector('#room-index').hidden");
  await screen("room-start");
  await click("#back-rooms");
  await click("#add-room");
  await click("#manage > summary");
  await wait("document.querySelector('#manage').open && document.querySelector('#address').offsetWidth>0");
  await click("#back-rooms");
  await run("window.scrollTo(0,0)");
  await click(".edit-portrait");
  await wait("!!document.querySelector('#portrait-form input:checked')");
  await click('#portrait-form input[value="cappello"]');
  await pause(250);
  await screen("design-picker");
  await click("#save-portrait");
  await wait(
    "document.querySelector('.hall-card img').src.endsWith('cappello.png')",
  );
  await go("/sale");
  await wait(
    "document.querySelector('.hall-card img')?.src.endsWith('cappello.png')",
  );
  await screen("design-single");
  await size(390, 845);
  await click(".edit-portrait");
  await screen("design-picker-mobile");
  await click("#cancel-portrait");
  await fit();
  await screen("design-single-mobile");
  await click("#add-room");
  await click("#manage > summary");
  await see(".room-tools");
  await screen("design-manage-mobile");
  await size(1440, 970);
  // Only for layout snapshots. checks/rooms.py tests actual processes and TLS.
  await run(`(()=>{
    const real = window.fetch;
    window.fetch=async(...args)=>{
      const r=await real(...args);
      if(args[0]!=="/api/rooms")return r;
      const body=await r.json();
      const rooms=body.rooms;
      const sample=(id,Room,RoomIcon,Name,Phase,UntilCut=0)=>{
        const v=structuredClone(rooms[0]);
        const d=v.Data;
        Object.assign(d.appearance,{Room,RoomIcon});
        Object.assign(d,{UntilCut,RoomID:id});
        Object.assign(d.project,{Name,Film:"sample"});
        d.state.Phase=Phase;
        return v;
      };
      rooms.push(sample("a","Sala Lumière","classica","Viaggio sulla Luna","first",45));
      rooms.push({...sample("b","Arena estiva","foulard","Il giardino delle meraviglie","holding"),Control:false});
      rooms.push({...sample("c","Sala 4 · Galleria","fiocco","Appuntamento a mezzanotte","second"),Online:false});
      return Response.json(body);
    };
  })()`);
  await wait("document.querySelectorAll('.hall-card').length===4");
  await wait(
    "[...document.querySelectorAll('.hall-card img')].every(img=>img.naturalWidth>0)",
  );
  await click("#back-rooms");
  await run("window.scrollTo(0,0)");
  await screen("design-multi");
  await run("document.querySelector('.hall-link[href]').focus()");
  await pause(1250);
  assert.ok((await run("document.activeElement?.matches('.hall-link')")).value);
  for (const width of [1024, 768, 390, 320]) {
    await size(width, 850);
    await fit();
    if (width === 390) {
      await run(
        "document.documentElement.dataset.theme='notte';document.activeElement.blur();window.scrollTo(0,0)",
      );
      await screen("design-multi-mobile");
    }
    await click("#add-room");
    await click("#manage > summary");
    await fit();
    await click("#back-rooms");
  }
  await go("/postazione");
  await wait("!document.querySelector('#sound-config').hidden");
  const checkCourtesy = async text => {
    await wait(`document.querySelector("#courtesy").value===${JSON.stringify(text)}
      && document.querySelector("#courtesy-preview span").textContent===${JSON.stringify(text)}
      && document.querySelector("#on-fail").disabled===${!text}`);
    assert.ok((await run(`(() => {
      const box = document.querySelector("#courtesy-preview"), line = box.querySelector("span");
      return !document.querySelector("#courtesy").required
        && getComputedStyle(box).backgroundColor==="rgb(0, 0, 0)"
        && getComputedStyle(line).color==="rgb(255, 255, 255)"
        && ["::before","::after"].every(p => getComputedStyle(line,p).content==="none");
    })()`)).value, "Courtesy screen must show only white text on black");
  };
  await checkCourtesy("");
  await see("#courtesy-preview");
  await screen("courtesy-empty-mobile");
  await run(
    "document.querySelector('#courtesy').value='Grazie per la pazienza';document.querySelector('#courtesy').dispatchEvent(new Event('input',{bubbles:true}))",
  );
  await checkCourtesy("Grazie per la pazienza");
  await checkSwitch("on-fail");
  await see("#sound-config");
  await fit();
  await screen("design-audio-mobile");
  await size(1440, 970);
  await see("#sound-config");
  await screen("design-audio");
  await click("#on-fail");
  await click("#save-sound");
  await wait("document.querySelector('.toast[data-type=success]')?.textContent.includes('salvate')");
  await go("/postazione");
  await wait("!document.querySelector('#sound-config').hidden");
  await checkCourtesy("Grazie per la pazienza");
  assert.equal((await run("document.querySelector('#on-fail').checked")).value,true);
  await run("document.querySelector('#courtesy').value='';document.querySelector('#courtesy').dispatchEvent(new Event('input',{bubbles:true}))");
  await click("#save-sound");
  await wait("document.querySelector('.toast[data-type=success]')?.textContent.includes('salvate')");
  await go("/postazione");
  await wait("!document.querySelector('#sound-config').hidden");
  await checkCourtesy("");
  assert.equal((await run("document.querySelector('#on-fail').checked")).value,false);
  await see("#sound-config");
  await screen("courtesy-empty");
  await run(
    'fetch("/api/studio/demo",{method:"POST",headers:{"X-Intervallo":"1","Content-Type":"application/json"},body:"{}"}).then(r=>r.json())',
  );
  await go("/diretta");
  await wait("!!document.querySelector('.remote-page-actions #full-action [data-command=full]') && !!document.querySelector('#retry-action [data-command=test]')");
  for (const [width, height] of [[1440,970],[390,844],[320,680]]) {
    await size(width,height);
    await fit();
    await wait(`(() => {
      const [test, full, change] = [...document.querySelectorAll(".remote-page-actions .button")].map(b => b.getBoundingClientRect());
      return Math.abs(test.top-full.top)<5 && test.right<=full.left &&
        (innerWidth<590 ? change.top>=full.bottom : change.left>=full.right);
    })()`);
    if (width !== 320) await screen(width===390 ? "telecomando-avvio-mobile" : "telecomando-avvio");
  }
  await click("#full-action button");
  await wait("document.activeElement.id==='no' && document.querySelector('#yes').textContent.includes('Avvia prova')");
  await click("#no");
  await wait("!document.querySelector('#dialog').open");
  await size(1440,970);
  await go("/libreria");
  await wait("!!document.querySelector('#shelf .empty-shelf')");
  await screen("design-assets");
  await click("#new-asset");
  await wait("!!document.querySelector('#dialog .media-picker')");
  await screen("library-source");
  await click("#dismiss");
  await click("[data-source=stock]");
  await click("[data-shelf=models]");
  await click("#shelf .stock-card");
  await wait("!!document.querySelector('#design-form')");
  await run(
    "document.querySelector('#card-title').value='Benvenuti in sala';document.querySelector('#card-title').dispatchEvent(new Event('input',{bubbles:true}))",
  );
  await click("#design-form .primary");
  await wait(
    "!!document.querySelector('.recent-asset') && !document.querySelector('#dialog').open",
  );
  await go("/libreria#repertorio=models");
  await wait(
    "[...document.querySelectorAll('#shelf .asset')].some(c=>c.textContent.includes('Benvenuti in sala')&&c.textContent.includes('Crea variante'))",
  );
  await go("/prepara/film");
  await wait("!document.querySelector('#wizard-form').inert");
  await checkSwitch("same-cut");
  await screen("design-cut");
  await go("/prepara/intervallo");
  await wait("!document.querySelector('#wizard-form').inert");
  await click("#add-item");
  await click("[data-source=stock]");
  await wait("!!document.querySelector('#shelf .asset')");
  await screen("library-picker");
  await click("#dismiss");
  await wait("!document.querySelector('#wizard-form').inert");
  await wait("document.querySelector('#second-film')?.offsetWidth>0");
  await click("#add-outro");
  await click("[data-source=stock]");
  await wait("!!document.querySelector('#shelf .ready-media .primary')");
  await click("#shelf .ready-media .primary");
  await wait("!!document.querySelector('#outro-sequence .sequence-item')");
  await click("#outro-sequence input[value=manual]");
  await click("#outro-0-wait-min");
  await wait("document.querySelector('#outro-0-wait-min')?.checked");
  await see("#outro-sequence");
  await screen("dopo-film");
  await run("document.querySelector('#outro-sequence .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))");
  await wait("!document.querySelector('#outro-sequence .sequence-item') && document.querySelector('#wait-min')?.checked");
  await run("document.querySelector('#sequence .sequence-item:last-child .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
  await wait("document.querySelector('#outro-0-wait-min')?.checked");
  await go("/prepara/intervallo");
  await wait("document.querySelector('#outro-0-wait-min')?.checked");
  await size(390,844);
  await see("#outro-sequence");
  await fit();
  await screen("dopo-film-mobile");
  await size(1440,970);
  await run(`(()=>{
    const draft=JSON.parse(sessionStorage.getItem('studio-draft'));
    sessionStorage.setItem("test-prev",JSON.stringify(draft));
    draft.p.BreakMode="none";
    sessionStorage.setItem('studio-draft',JSON.stringify(draft));
  })()`);
  await go("/prepara/intervallo");
  await wait("document.querySelector('#outro-0-wait-min')?.checked && !document.querySelector('#second-film').offsetWidth");
  await wait("document.querySelector('.film-divider').textContent.includes('Film intero')");
  await run("sessionStorage.setItem('studio-draft',sessionStorage.getItem('test-prev'))");
  await go("/prepara/intervallo");
  await wait("!document.querySelector('#wizard-form').inert && !!document.querySelector('#second-film').offsetWidth");
  await click("#sequence .sequence-item:first-child input[value=manual]");
  await checkSwitch("pause-0-wait-min");
  await click("#pause-0-wait-min");
  await click("#pause-0-wait-limit");
  await see("#sequence .sequence-item:first-child");
  await screen("item-waits");
  await run(
    "document.querySelector('#sequence .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))",
  );
  await wait(
    "document.querySelector('#lead-0-wait-min')?.checked && document.querySelector('#lead-0-wait-limit').checked",
  );
  await run(
    "document.querySelector('#lead-sequence .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))",
  );
  await wait(
    "document.querySelector('#pause-0-wait-min')?.checked && document.querySelector('#pause-0-wait-limit').checked",
  );
  await run(
    "document.querySelector('#pause-0-wait-min-time input').value='6';document.querySelector('#pause-0-wait-min-time input').dispatchEvent(new Event('input',{bubbles:true}))",
  );
  await wait(
    "document.querySelector('#sequence .step-error').textContent.includes('massima')",
  );
  await wait("document.querySelector('.toast')?.textContent.includes('massima')");
  await click(".toast-close");
  await click("#next");
  await wait("document.querySelector('.toast')?.textContent.includes('Vedi nella scaletta')");
  await run(
    "document.querySelector('#pause-0-wait-min-time input').value='0';document.querySelector('#pause-0-wait-min-time input').dispatchEvent(new Event('input',{bubbles:true}))",
  );
  await wait(
    "document.querySelector('#sequence .step-error').textContent===''",
  );
  await wait("!document.querySelector('.toast')");

  await size(390, 844);
  await fit();
  await see("#sequence .sequence-item:first-child");
  await screen("item-waits-mobile");
  await size(320, 740);
  await fit();
  await size(1440, 970);
  await click("#sequence .sequence-item:first-child input[value=auto]");
  await checkSwitch("wait-limit");
  await click("#wait-limit");
  await see("#wait-options");
  await screen("design-wait");
  await run(`(() => {
    const draft = JSON.parse(sessionStorage.getItem("studio-draft"));
    draft.p.Sequence.pop();
    draft.p.Sequence.push({Kind:"video",File:"studio/Conto alla rovescia 60 s.mp4", Seconds:60});
    sessionStorage.setItem("studio-draft",JSON.stringify(draft));
  })()`);
  await go("/prepara/intervallo");
  await wait("!document.querySelector('#wizard-form').inert");
  await size(390, 845);
  await checkSwitch("repeat-final");
  await wait("document.querySelector('#wait-limit').checked");
  await see("#wait-options");
  await fit();
  await wait(
    `document.querySelector("#next").offsetWidth === document.querySelector(".form-footer").clientWidth`,
  );
  await screen("design-countdown-mobile");
  await click("input[name=resume][value=auto]");
  await wait("!document.querySelector('#wait-options')");
  await click("input[name=resume][value=manual]");
  await wait("!document.querySelector('#wait-options').hidden");
  console.log(
    "Libreria, scelta sala, anteprima di cortesia e limiti per elemento verificati.",
  );
  const { checkOperator } = await import("./operator.mjs");
  await checkOperator({ go, run, wait, click, screen, size, fit, preload });
}
