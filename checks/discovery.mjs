import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";

export async function checkDiscovery({home,appPath,testDir,go,run,wait,click,pause,screen,viewport}) {
  const processes = [];
  const value = async e => (await run(e)).value;
  async function api(url,route,body) {
    const res = await fetch(url+"/api/"+route,body ? {
      method:"POST",headers:{Origin:url,"X-Intervallo":"1","Content-Type":"application/json"},
      body:JSON.stringify(body),
    } : {});
    assert.equal(res.status,200,route);
    return res.json();
  }
  async function room(name,icon,url) {
    if (!url) {
      const dir = path.join(testDir,name);
      await fs.mkdir(dir);
      const child = spawn(appPath,[],{env:{...process.env,APPDATA:dir,INTERVALLO_NO_BROWSER:"1"},windowsHide:true});
      processes.push(child);
      for await (const line of readline.createInterface({input:child.stdout})) {
        if (line.startsWith("Regia: ")) url = line.slice(7);
        if (line.startsWith("PIN: ")) break;
      }
    }
    const look = (await api(url,"status")).appearance;
    await api(url,"studio/appearance",{...look,Room:name,RoomIcon:icon,Theme:"notte"});
    return url;
  }
  const visible = (url,Visible) => api(url,"rooms/discovery",{Action:"visibility",Visible});
  const capture = async (name,width=1280,height=820) => {
    await viewport(width,height);
    await pause(320);
    assert.ok(await value("document.documentElement.scrollWidth<=innerWidth"),"Overflow "+name);
    await screen("sale-"+name);
  };
  const button = name => "Array.from(document.querySelectorAll('.room-option')).find(el=>el.textContent.includes('"+name+"'))";
  try {
    await room("Sala Aurora","classica",home);
    const iris=await room("Sala Iris","fiocco");
    const luna=await room("Sala Luna","foulard");
    const blu=await room("Sala Blu","cappello");
    await go("/sale",iris);
    await wait("!!document.querySelector('#visibility-row')?.offsetWidth");
    await click("#visible-room");
    await wait("document.querySelector('#visibility-hint').textContent.includes('possono invitarti')");
    await visible(luna,true);
    await visible(blu,true);
    await go("/sale");
    await wait("!!document.querySelector('#add-room')?.offsetWidth");
    await click("#add-room");
    await wait("!!"+button("Sala Iris")+" && !!"+button("Sala Blu")+" && !!"+button("Sala Luna"),18000);
    await run(button("Sala Luna")+".click()");
    assert.equal(await value("document.querySelector('#requested-role').value"),"view");
    await capture("01-ricerca");
    await capture("01-mobile",390,790);
    await capture("01-piccola",320,700);
    await visible(luna,false);
    await wait("document.querySelector('#send-invite').disabled && !document.querySelector('.room-option[aria-pressed=true]')",15000);
    await run(button("Sala Iris")+".click()");
    await wait("document.querySelector('#send-invite').textContent.includes('Invita Sala Iris')");
    await click("#invite-options .select-trigger");
    await click("#invite-options [role=option]:last-child");
    assert.equal(await value("document.querySelector('#requested-role').value"),"control");
    await click("#send-invite");
    await wait("document.querySelector('#pair-digits')?.textContent.length===7");
    const code = await value("document.querySelector('#pair-digits').textContent");
    assert.equal(await value("document.querySelector('#pair-accept').hidden"),true);
    await capture("02-invito");
    await go("/",iris);
    await wait("!!document.querySelector('.toast a[href=\"/sale\"]')");
    await pause(2100);
    assert.equal(await value("document.querySelectorAll('.toast a[href=\"/sale\"]').length"),1);
    await capture("02-notifica");
    await click(".toast a[href='/sale']");
    await wait("location.pathname==='/sale' && !!document.querySelector('#pair-accept')?.offsetWidth");
    assert.equal(await value("document.querySelector('#pair-digits').textContent"),code);
    assert.equal(await value("document.querySelector('#pair-permission').textContent"),"Visualizzazione e comandi");
    assert.equal(await value("!!document.querySelector('.toast a[href=\"/sale\"]')"),false);
    await capture("03-conferma");
    await capture("03-mobile",320,760);
    await click("#pair-accept");
    await wait("document.querySelector('#room-request').hidden && !document.querySelector('#linked-info').hidden",16000);
    await go("/sale");
    await wait("document.querySelectorAll('.hall-card').length===2 && !document.querySelector('#linked-info').hidden");
    assert.equal(await value("document.querySelector('#manage').hidden"),true);
    await capture("04-associata");
    await capture("04-mobile",390,850);
    await click("#add-room");
    await wait("!!"+button("Sala Blu"));
    assert.equal(await value("!!"+button("Sala Iris")),false);
    await visible(blu,false);
    await wait("!!document.querySelector('#scan-again').offsetWidth",17000);
    assert.ok(await value("document.querySelector('#scan-hint').textContent.includes('Visibile in rete')"));
    await capture("05-vuota",375,720);
    await click("#manage > summary");
    await wait("document.querySelector('#manage').open && document.querySelector('#invite-panel').offsetWidth>0");
    await capture("06-associazioni",1280,950);
    await click("#back-rooms");
    assert.equal(await value("document.querySelector('#manage').hidden"),true);
  } finally {
    for (const child of processes) child.kill();
  }
}
