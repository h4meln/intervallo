// Windows integration test. Start after compiling Intervallo.exe.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
const testDir = await fs.mkdtemp(path.join(os.tmpdir(), "intervallo-test-"));
const profile = path.join(testDir, "firefox");
await fs.mkdir(profile);
console.log("Artefatti di collaudo", testDir);
const samples = path.resolve("media");
const webmPreview = process.env.STUDIO_TEST_WEBM === "1";
const fromStorage = process.env.STUDIO_TEST_STORAGE === "1";
let movie = path.join(samples, "sala.mp4");
if (webmPreview) {
  movie = path.join(testDir, "Anteprima in sala.webm");
  const encoded = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=12",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=stereo",
      "-t",
      "18",
      "-c:v",
      "libvpx",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-c:a",
      "libopus",
      movie,
    ],
    { encoding: "utf8" },
  );
  assert.equal(encoded.status, 0, encoded.stderr);
}
const hdPreview = process.env.STUDIO_TEST_HD === "1";
if (hdPreview) {
  movie = path.join(testDir, "Film HD.mp4");
  const encoded = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=1920x1080:rate=24",
      "-t",
      "18",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-g",
      "192",
      "-threads",
      "4",
      "-movflags",
      "+faststart",
      movie,
    ],
    { encoding: "utf8" },
  );
  assert.equal(encoded.status, 0, encoded.stderr);
}
const appPath = path.join(testDir, "Intervallo.exe");
await fs.copyFile(
  path.resolve(process.env.INTERVALLO_TEST_BINARY || "Intervallo.exe"),
  appPath,
);
const app = spawn(appPath, [], {
  env: {
    ...process.env,
    APPDATA: testDir,
    INTERVALLO_NO_BROWSER: process.env.STUDIO_TEST_DESIGN || process.env.STUDIO_TEST_COLLECTION || process.env.STUDIO_TEST_STATION || process.env.STUDIO_TEST_TOASTS || process.env.STUDIO_TEST_DISCOVERY || process.env.STUDIO_TEST_STOP || process.env.STUDIO_TEST_CABINA ? "1" : "",
    INTERVALLO_NO_AUTOLAUNCH: "",
  },
  windowsHide: false,
});
const port = await new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const browser = spawn(
  path.join(process.env.ProgramFiles, "Mozilla Firefox", "firefox.exe"),
  [
    "-headless",
    "-no-remote",
    "-profile",
    profile,
    "--remote-debugging-port=" + port,
  ],
  {
    windowsHide: true,
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
  },
);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let socket, context, cmd, home;
const errors = [];
try {
  const rl = readline.createInterface({ input: app.stdout });
  let remote, pin;
  for await (const line of rl) {
    if (line.startsWith("Regia: ")) home = line.slice(7);
    if (line.startsWith("Secondo PC: "))
      remote = line.slice(12).trim().split(/\s+/)[0];
    if (line.startsWith("PIN: ")) {
      pin = line.slice(5);
      break;
    }
  }
  assert.ok(home);
  for (let i = 0; i < 100; i++) {
    socket = new WebSocket("ws://127.0.0.1:" + port + "/session");
    if (
      await new Promise((resolve) => {
        socket.addEventListener("open", () => resolve(true), { once: true });
        socket.addEventListener("error", () => resolve(false), { once: true });
      })
    )
      break;
    await pause(150);
  }
  assert.equal(socket.readyState, WebSocket.OPEN);
  let id = 0;
  const pending = new Map();
  socket.addEventListener("message", (evt) => {
    const msg = JSON.parse(evt.data);
    if (
      msg.method === "log.entryAdded" &&
      msg.params.type === "javascript" &&
      msg.params.level === "error"
    ) {
      errors.push(msg.params.text);
    }
    const handler = pending.get(msg.id);
    if (!handler) return;
    pending.delete(msg.id);
    clearTimeout(handler.timer);
    if (msg.type === "error")
      handler.reject(new Error(handler.method + " " + msg.message));
    else handler.resolve(msg.result);
  });
  cmd = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const key = ++id;
      const timer = setTimeout(() => {
        pending.delete(key);
        reject(new Error("Comando Firefox scaduto: " + method));
      }, 45000);
      pending.set(key, { resolve, reject, method, timer });
      socket.send(JSON.stringify({ id: key, method, params }));
    });
  await cmd("session.new", { capabilities: { alwaysMatch: {} } });
  await cmd("session.subscribe", { events: ["log.entryAdded"] });
  context = (await cmd("browsingContext.getTree")).contexts[0].context;
  const desktop = context;
  const go = async (route, origin = home) =>
    cmd("browsingContext.navigate", {
      context,
      url: origin + route,
      wait: "complete",
    });
  async function run(expression) {
    const res = await cmd("script.evaluate", {
      expression,
      target: { context },
      awaitPromise: true,
    });
    if (res.type === "exception") throw new Error(res.exceptionDetails.text);
    return res.result;
  }
  async function wait(expression, ms = 12000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if ((await run(expression)).value === true) return;
      } catch {}
      await pause(120);
    }
    throw new Error(
      "Attesa scaduta " +
        expression +
        " · " +
        (await run("document.body.innerText.slice(-1300)")).value,
    );
  }
  const selector = (s) => "document.querySelector(" + JSON.stringify(s) + ")";
  async function click(s) {
    await wait("Boolean(" + selector(s) + "&&!" + selector(s) + ".disabled)");
    await run(selector(s) + ".click()");
  }
  async function fill(s, v) {
    await run(
      selector(s) +
        ".value=" +
        JSON.stringify(v) +
        ";" +
        selector(s) +
        '.dispatchEvent(new Event("input",{bubbles:true}))',
    );
  }
  async function screen(name) {
    const { data } = await cmd("browsingContext.captureScreenshot", {
      context,
    });
    await fs.writeFile(
      path.join(testDir, name + ".png"),
      Buffer.from(data, "base64"),
    );
  }
  async function choose(file) {
    if (fromStorage) {
      const byName = (name) =>
        "Array.from(document.querySelectorAll('#files .pick-entry')).find(b=>b.textContent.includes(" +
        JSON.stringify(name) +
        "))";
      for (const name of [
        path.basename(path.dirname(file)),
        path.basename(file),
      ]) {
        await wait("!!" + byName(name));
        await run(byName(name) + ".click()");
      }
      await wait("!document.querySelector('#dialog').open");
      return;
    }
    await wait(
      "document.querySelector('#local-choice')?.textContent.includes('Collega da questo PC')",
    );
    assert.equal(
      (await run("!!document.querySelector('#upload-file')")).value,
      false,
    );
    await click("#local-choice");
    const chosen = spawnSync(
      "python",
      ["checks/select_test_file.py", String(app.pid), file],
      { encoding: "utf8", timeout: 22000 },
    );
    assert.equal(chosen.status, 0, chosen.stderr + chosen.stdout.slice(-2000));
    await wait("!document.querySelector('#dialog').open");
  }
  if (process.env.STUDIO_TEST_CABINA) {
    const {checkCabina} = await import("./cabina.mjs");
    const preload = (fn) => cmd("script.addPreloadScript", {functionDeclaration: fn.toString()});
    const viewport = (width, height) =>
      cmd("browsingContext.setViewport", {context, viewport: {width, height}});
    const previewFixture = process.env.INTERVALLO_TEST_WEBM_FILE || (webmPreview && movie);
    if (previewFixture) {
      const imports = path.join(testDir,"Intervallo","Importati");
      await fs.mkdir(imports,{recursive:true});
      await fs.copyFile(previewFixture,path.join(imports,"cabina.webm"));
    }
    await checkCabina({go, run, wait, click, pause, screen, viewport, preload, fill, webmPreview:!!previewFixture});
    assert.deepEqual(errors, []);
  } else if (process.env.STUDIO_TEST_STOP) {
    const {checkStop} = await import("./stop.mjs");
    const preload = (fn) => cmd("script.addPreloadScript", {functionDeclaration: fn.toString()});
    const viewport = (width, height) =>
      cmd("browsingContext.setViewport", {context, viewport: {width, height}});
    await checkStop({go, run, wait, click, pause, screen, viewport, preload});
    assert.deepEqual(errors, []);
  } else if (process.env.STUDIO_TEST_DISCOVERY) {
    const {checkDiscovery} = await import("./discovery.mjs");
    const viewport = (width, height) =>
      cmd("browsingContext.setViewport", {context, viewport: {width, height}});
    await checkDiscovery({home,appPath,testDir,go,run,wait,click,pause,screen,viewport});
    assert.deepEqual(errors, []);
    console.log("Ricerca, invito, avviso e accettazione tra regie verificati.");
  } else if (process.env.STUDIO_TEST_TOASTS) {
    const {checkToasts} = await import("./toasts.mjs");
    const viewport = (width, height) =>
      cmd("browsingContext.setViewport", {context, viewport: {width, height}});
    const preload = (fn) => cmd("script.addPreloadScript", {functionDeclaration: fn.toString()});
    await checkToasts({go, run, wait, click, pause, screen, viewport, preload, fill});
    assert.deepEqual(errors, []);
    console.log("Notifiche della regia verificate.");
  } else if (process.env.STUDIO_TEST_STATION) {
    const {checkStation} = await import("./station.mjs");
    const viewport = (width, height) =>
      cmd("browsingContext.setViewport", {context, viewport: {width, height}});
    const preload = (fn) => cmd("script.addPreloadScript", {functionDeclaration: fn.toString()});
    await checkStation({go, run, wait, click, pause, screen, viewport, preload});
    assert.deepEqual(errors, []);
    console.log("Postazione, verifica VLC e aggiornamenti verificati.");
  } else if (process.env.STUDIO_TEST_COLLECTION) {
    const {checkCollection} = await import("./collection.mjs");
    const viewport = (width, height) =>
      cmd("browsingContext.setViewport", {context, viewport: {width, height}});
    const upload = async file => {
      const input = await run(selector("#upload-file"));
      await cmd("input.setFiles", {
        context, element: { sharedId: input.sharedId }, files: [file],
      });
    };
    await checkCollection({
      go, run, wait, click, fill, pause, screen, viewport, samples, testDir,
      choose, remote, pin, upload,
    });
    assert.deepEqual(errors, []);
    console.log("Libreria per cartelle e repertorio verificati.");
  } else if (process.env.STUDIO_TEST_DESIGN) {
    const { checkDesign } = await import("./design.mjs");
    const viewport = (width, height) =>
      cmd("browsingContext.setViewport", {context, viewport: {width, height}});
    const preload = (fn) => cmd("script.addPreloadScript", {functionDeclaration: fn.toString()});
    await checkDesign({go, run, wait, click, pause, screen, viewport, preload});
    assert.deepEqual(errors, []);
    console.log("Verifiche grafiche completate.");
  } else {
  // Keep a real Firefox tab suspended before it receives the host's document.
  // The tray must open a working operator console while this exact URL hangs.
  const stuck = (await cmd("browsingContext.create", { type: "tab" })).context;
  await cmd("session.subscribe", {
    events: ["network.beforeRequestSent"],
    contexts: [stuck],
  });
  const { intercept } = await cmd("network.addIntercept", {
    phases: ["beforeRequestSent"],
    contexts: [stuck],
    urlPatterns: [{ type: "string", pattern: home + "/" }],
  });
  const blockedRequest = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Scheda di prova non sospesa")),
      8000,
    );
    const observe = (event) => {
      const { method, params } = JSON.parse(event.data);
      if (
        method !== "network.beforeRequestSent" ||
        params.context !== stuck ||
        !params.isBlocked
      )
        return;
      clearTimeout(timeout);
      socket.removeEventListener("message", observe);
      resolve(params.request.request);
    };
    socket.addEventListener("message", observe);
  });
  const navigation = cmd("browsingContext.navigate", {
    context: stuck,
    url: home + "/",
    wait: "none",
  });
  const request = await blockedRequest;
  const native = spawnSync(
    "python",
    ["checks/regia_window.py", "--reopen", String(app.pid)],
    { encoding: "utf8", timeout: 80000 },
  );
  assert.equal(native.status, 0, native.stdout + native.stderr);
  await cmd("network.removeIntercept", { intercept });
  await cmd("network.continueRequest", { request });
  await navigation;
  await cmd("browsingContext.close", { context: stuck });
  console.log(
    "Regia Windows operativa con la scheda Firefox bloccata sullo stesso indirizzo.",
  );
  const retryTest = await cmd("script.addPreloadScript", {
    functionDeclaration: `()=>{if(location.pathname!=="/")return;const original=window.fetch;let interrupted=false;window.fetch=async(...args)=>{if(!interrupted && args[0]==="/api/status"){interrupted=true;throw new TypeError("transitorio");}return original(...args);};}`,
  });
  await go("/");
  await cmd("script.removePreloadScript", { script: retryTest.script });
  await cmd("browsingContext.setViewport", {
    context,
    viewport: { width: 1440, height: 1000 },
  });
  await wait("document.querySelectorAll('.widget').length===3");
  if (remote)
    await wait("document.querySelector('.quick-pair img')?.naturalWidth===256");
  await screen("01-panoramica");
  assert.equal(
    (await run("getComputedStyle(document.querySelector('#menu')).display"))
      .value,
    "none",
  );
  await go("/postazione");
  await wait(
    "document.querySelector('#engine')?.textContent.includes('Pronto')",
  );
  if (remote) {
    await wait("document.querySelector('#pair-qr')?.naturalWidth===256");
    const qr = path.join(testDir, "pair.png");
    const imgUrl = (await run("document.querySelector('#pair-qr').src")).value;
    await fs.writeFile(
      qr,
      Buffer.from(await (await fetch(imgUrl)).arrayBuffer()),
    );
    const decoded = spawnSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-i",
        qr,
        "-vf",
        "quirc,metadata=print",
        "-f",
        "null",
        "-",
      ],
      { encoding: "utf8" },
    );
    assert.equal(decoded.status, 0);
    assert.ok(decoded.stderr.includes(remote + "/diretta"), decoded.stderr);
    console.log("QR decodificato da un lettore indipendente.");
  }
  assert.equal((await run("!!document.querySelector('#root-form')")).value,false);
  await go("/libreria");
  await click("#new-asset");
  await wait("!!document.querySelector('#root-form')");
  if (!fromStorage) {
    await click("#add-source");
    const canceled = spawnSync(
      "python",
      ["checks/select_test_file.py", String(app.pid), "--cancel-folder"],
      { encoding: "utf8", timeout: 65000 },
    );
    assert.equal(canceled.status, 0, canceled.stderr);
    await wait("!document.querySelector('#add-source').disabled");
  }
  await click(".network-choice summary");
  await fill("#root-path", samples);
  await click("#root-form button");
  await wait("document.querySelector('#shelf').textContent.includes('media')");
  if (fromStorage && webmPreview) {
    await click("#new-asset");
    await click(".network-choice summary");
    await fill("#root-path", testDir);
    await click("#root-form button");
    await wait("document.querySelector('#shelf').textContent.includes('intervallo-test')");
  }
  await go("/");
  await wait("document.querySelectorAll('.widget').length===3");
  await click("#hero-action");
  await wait("document.body.dataset.view==='film'");
  await wait(
    "typeof document.querySelector(\u0027#pick-film\u0027)?.onclick===\u0027function\u0027",
  );
  await go("/progetti");
  await wait(
    "location.pathname==='/prepara/film' && typeof document.querySelector('#save-draft')?.onclick==='function'",
  );
  await fill("#name", "Programma di sabato");
  await click("#save-draft");
  await wait(
    "location.pathname==='/progetti' && !!document.querySelector('.draft-card')",
  );
  await run(
    "sessionStorage.removeItem('studio-draft');localStorage.removeItem('studio-draft')",
  );
  await click(".draft-card .open-project");
  await wait("document.querySelector('#name')?.value==='Programma di sabato'");
  await click("#pick-film");
    await click("#new-asset");
  await wait("!!document.querySelector(\u0027#files .pick-entry\u0027)");
  await screen("01a-scelta-film");
  await choose(movie);
  await click("#choose-cover");
  await click("#new-asset");
  await choose(path.join(samples, "intervallo.jpg"));
  await wait(
    "document.querySelector('#cover-preview').style.backgroundImage.includes('/api/studio/image') && document.querySelector('.film-source').dataset.cover === document.querySelector('#cover-preview').dataset.cover",
  );
  const linked = JSON.parse(
    await fs.readFile(
      path.join(testDir, "Intervallo", "progetto.json"),
      "utf8",
    ),
  ).Linked;
  if (!fromStorage) assert.ok(Object.values(linked).includes(movie));
  assert.deepEqual(
    await fs
      .readdir(path.join(testDir, "Intervallo", "Importati"))
      .catch((e) => {
        if (e.code === "ENOENT") return [];
        throw e;
      }),
    [],
  );
  await wait(
    webmPreview
      ? "/00:(18|19)/.test(document.querySelector('#duration-info').textContent)"
      : "document.querySelector('#duration-info').textContent.includes('00:18')",
  );
  await fill("#name", "Proiezione di collaudo");
  await click('[data-mode="none"]');
  await wait("document.querySelector('#find-scene').hidden");
  await click('[data-mode="manual"]');
  await wait("document.querySelector('.film-cut fieldset').hidden");
  await click('[data-mode="programmed"]');
  await click("#same-cut");
  await click("#resume-scene");
  await wait("!document.querySelector('#time-entry').disabled");
  await click("#time-entry");
  await run(
    "document.querySelector('#time-jump input').value='00:00,000'; document.querySelector('#time-jump').requestSubmit()",
  );
  await click("#use-frame");
  await wait(
    "JSON.parse(sessionStorage.getItem('studio-draft')).p.ResumeAtMS===0",
  );
  await click("#same-cut");
  await wait(
    "JSON.parse(sessionStorage.getItem('studio-draft')).p.ResumeAtMS==null",
  );
  await screen("01b-film-e-ripresa");
  await click("#find-scene");
  await wait(
    "!!document.querySelector('#film-preview') && (document.querySelector('#film-preview').readyState>=1 || !!document.querySelector('#film-preview').error)",
  );
  if (
    (
      await run(
        "Number.isFinite(document.querySelector('#film-preview').duration)",
      )
    ).value
  ) {
    await wait("!document.querySelector('#use-frame').disabled");
    assert.equal(
      (await run("document.querySelector('#film-preview').controls")).value,
      false,
    );
    assert.equal(
      (await run("!!document.querySelector('#filmstrip')")).value,
      false,
    );
    await click("#scene-audio");
    const trial = await run(`(async()=>{
      const v=document.querySelector("#film-preview"),s=document.querySelector("#scene-scrub");
      const until=async(test)=>{const end=performance.now()+8000;while(!test()){if(performance.now()>end)throw new Error("Timeout anteprima");await new Promise(r=>setTimeout(r,16));}};
      const start=performance.now();
      document.querySelector("#scene-play").click(); await until(()=>!v.paused && v.readyState>=2);
      const pos=v.currentTime;await until(()=>v.currentTime>pos+.035);
      const first=performance.now()-start;await until(()=>v.currentTime>pos+.25);
      let seeks=0;const seek=()=>seeks++;v.addEventListener("seeking",seek);
      // One gesture can generate hundreds of range input updates on a touchpad.
      for(let i=0;i<180;i++){s.value=String(2+i/30);s.dispatchEvent(new Event("input",{bubbles:true}));}
      const final=Number(s.value),release=performance.now();
      await until(()=>!v.seeking && Math.abs(v.currentTime-final)<.03);
      v.removeEventListener("seeking",seek);
      return JSON.stringify({first:Math.round(first),seek:Math.round(performance.now()-release),seeks});
    })()`);
    const metrics = JSON.parse(trial.value);
    assert.ok(metrics.seeks <= 2, JSON.stringify(metrics));
    console.log("Anteprima, avvio e salto finale in ms", metrics);
    const rect = JSON.parse(
      (
        await run(
          "(()=>{const r=document.querySelector('#scene-scrub').getBoundingClientRect();return JSON.stringify([r.x,r.y,r.width,r.height])})()",
        )
      ).value,
    );
    const [x, y, width, height] = rect;
    await click("#scene-play");
    await wait("!document.querySelector('#film-preview').paused");
    await cmd("input.performActions", {
      context,
      actions: [
        {
          type: "pointer",
          id: "scrub-drag",
          parameters: { pointerType: "mouse" },
          actions: [
            {
              type: "pointerMove",
              x: Math.round(x + width * 0.2),
              y: Math.round(y + height / 2),
            },
            { type: "pointerDown", button: 0 },
            {
              type: "pointerMove",
              x: Math.round(x + width * 0.72),
              y: Math.round(y + height / 2),
              duration: 160,
            },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    });
    await wait(
      "(()=>{const v=document.querySelector('#film-preview');return !v.paused && !v.seeking && v.currentTime>v.duration*.65})()",
    );
    await click("#scene-play");

    await run(
      "(()=>{const s=document.querySelector('#scene-scrub');const r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width*.75}));})()",
    );
    await wait(
      "!document.querySelector('#hover-frame').hidden && !document.querySelector('#hover-frame canvas').hidden",
    );
    await wait(
      "Math.abs(Number(document.querySelector('#hover-frame').dataset.frameTime) - document.querySelector('#film-preview').duration*.75)<.05",
    );
    await screen("02a-anteprima");
    await click("#midpoint");
    await wait(
      "Math.abs(document.querySelector('#film-preview').currentTime-document.querySelector('#film-preview').duration/2)<.01",
    );
    await run(
      "window.expectedCut=Math.round(document.querySelector('#film-preview').duration*500)",
    );

    await click("#zoom-range");
    await wait(
      "Math.abs(document.querySelector('#scene-scrub').max-document.querySelector('#scene-scrub').min-10)<.001",
    );
    await run(
      "(()=>{const s=document.querySelector('#scene-scrub'),r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width*.25}));})()",
    );
    await wait(
      "Math.abs(Number(document.querySelector('#hover-frame').dataset.frameTime)-(Number(document.querySelector('#scene-scrub').min)+2.5))<.04",
    );
    await click("#time-entry");
    await fill("#jump-value", "00:99");
    await click("#time-jump button:not([type=button])");
    await wait(
      "document.querySelector('#jump-value').getAttribute('aria-invalid')==='true'",
    );
    await fill("#jump-value", "00:06,250");
    await click("#time-jump button:not([type=button])");
    await wait(
      "document.querySelector('#scene-time').textContent==='00:06,250'",
    );
    await click("#fine-later");
    await wait(
      "document.querySelector('#scene-time').textContent==='00:06,350'",
    );
    await click("#audition");
    await wait("!document.querySelector('#film-preview').paused");
    await wait(
      "document.querySelector('#audition-state').hidden && document.querySelector('#film-preview').paused && document.querySelector('#scene-time').textContent==='00:06,350'",
    );
    await cmd("browsingContext.setViewport", {
      context,
      viewport: { width: 360, height: 740 },
    });
    await wait(
      "document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth+1",
    );
    await screen("02b-player-mobile");
    await cmd("browsingContext.setViewport", {
      context,
      viewport: { width: 1440, height: 1000 },
    });
    await click("#full-range");
    await click("#midpoint");
    await wait(
      "Math.abs(Number(document.querySelector('#scene-scrub').value)*1000-window.expectedCut)<1",
    );
    await click("#use-frame");
    console.log("Anteprima video e selezione del punto di stacco verificate.");
  } else {
    await wait(
      "document.querySelector('#preview-status').textContent.includes('formato')",
    );
    assert.ok(
      !webmPreview && !hdPreview,
      "Il browser non ha riprodotto il film di prova.",
    );
    await click("#midpoint");
    await wait(
      "document.querySelector('#scene-time').textContent.startsWith('00:09')",
    );
    await click("#use-frame");
  }
  if (webmPreview)
    await wait(
      "(() => {const p=JSON.parse(sessionStorage.getItem('studio-draft')).p;return p.Film.startsWith('" +
        (fromStorage ? (webmPreview ? "1/" : "0/") : "linked/") +
        "') && p.Cut*1000+p.CutMillis===window.expectedCut})()",
    );
  await fill("#cut .unit-stepper:last-child input", "7");
  await click("#next");
  await wait(
    "document.querySelectorAll('#sequence .select-content img').length===2",
  );
  await wait("document.querySelector('#sequence img').naturalWidth===1280");
  await click("#save-draft");
  await wait("!!document.querySelector('.draft-card')");
  await click(".draft-card .open-project");
  await wait(
    "location.pathname==='/prepara/intervallo' && !!document.querySelector('.select-content')",
  );
  await click("#add-item");
  await click("[data-source=stock]");
  await click("[data-shelf=videos]");
  await screen("02c-repertorio");
  await click("[data-stock-video=countdown]");
  await fill("#leader-length input", "7");
  await wait("document.querySelector('.leader-still b').textContent==='7'");
  await screen("02d-countdown");
  await click("#leader-form .primary");
  await wait(
    "document.querySelectorAll('.sequence-item').length===3 && JSON.parse(sessionStorage.getItem('studio-draft')).p.Sequence.at(-1).NaturalSeconds===7",
  );
  await click(".sequence-item:last-child .remove");
  await click(".select-content");
  await click("[data-source=stock]");
  await click("[data-shelf=models]");
  await click("#design-card");
  await run(
    "for(const [id,value] of [['card-style','pellicola'],['card-font','mono'],['card-position','center'],['card-scale','grande']]){const e=document.getElementById(id);e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));}",
  );
  await fill("#card-title", "Intervallo in sala");
  await click("#design-form button.primary");
  await wait(
    "document.querySelector('.item-info h3').textContent==='Intervallo in sala'",
  );
  await fill(".sequence-item:first-child .unit-stepper:first-child input", "0");
  await fill(".sequence-item:first-child .unit-stepper:last-child input", "2");
  await click("#add-item");
  await click("#new-asset");
  await click("#server-choice");
  await wait("document.querySelector('#files').textContent.includes('media')");
  await run(
    "[...document.querySelectorAll('#files button')].find(el=>el.textContent.includes('media')).click()",
  );
  await wait(
    "document.querySelector('#files').textContent.includes('sala.mp4')",
  );
  await fill("#filter", "sala");
  await click("#files button");
  await wait(
    "document.querySelectorAll('.sequence-item').length===3 && JSON.parse(sessionStorage.getItem('studio-draft')).p.Sequence.at(-1).NaturalSeconds===18 && !!document.querySelector('.sequence-item:last-child fieldset')",
  );
  await run(
    "document.querySelector('.sequence-item:last-child .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))",
  );
  await wait(
    "document.querySelector('.sequence-item:nth-child(2) h3').textContent==='sala.mp4'",
  );
  await fill(".sequence-item:nth-child(2) .unit-stepper:last-child input", "4");
  await click("#sequence .sequence-item:last-child input[value=auto]");
  await wait(
    "!!document.querySelector('#sequence .sequence-item:last-child .time-fields input') && document.querySelector('#sequence .sequence-item:last-child .resume-hint').textContent.includes('automaticamente')",
  );
  await click("#sequence .sequence-item:last-child input[value=manual]");
  assert.equal(
    (
      await run(
        "!!document.querySelector('#sequence .sequence-item:last-child fieldset,.item-manual')",
      )
    ).value,
    false,
  );
  await click("#add-item");
  await click("[data-source=stock]");
  await click("#shelf .ready-media .primary");
  await wait("document.querySelectorAll('.sequence-item').length===4");
  await click(".sequence-item:last-child .remove");
  await wait("document.querySelectorAll('.sequence-item').length===3");
  assert.equal(
    (
      await run(
        "!!document.querySelector('#sequence .sequence-item:last-child fieldset,.item-manual')",
      )
    ).value,
    false,
  );
  await wait(
    "(()=>{const c=document.querySelector('#sequence .sequence-item'),r=c.getBoundingClientRect(),g=c.querySelector('.drag-grip').getBoundingClientRect();return Math.abs(g.top+g.height/2-r.top-r.height/2)<1 && r.right-g.right<12})()",
  );
  await screen("02-intervallo");
  await click(".sequence-item:nth-child(2) .reset-length");
  await wait(
    "document.querySelector('.sequence-item:nth-child(2) .unit-stepper:last-child input').value==='18'",
  );
  await fill(".sequence-item:nth-child(2) .unit-stepper:last-child input", "4");
  await click("#add-lead");
  await click("[data-source=stock]");
  await click("#shelf .ready-media .primary");
  await wait(
    "document.querySelectorAll('#lead-sequence .sequence-item').length===1",
  );
  await run(
    "document.querySelector('#lead-sequence .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))",
  );
  await wait(
    "document.querySelectorAll('#sequence .sequence-item').length===4",
  );
  await run(
    "document.querySelector('#sequence .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))",
  );
  await wait(
    "document.querySelectorAll('#lead-sequence .sequence-item').length===1",
  );
  await click("#wait-limit");
  await wait("document.querySelector('#wait-time input')?.value==='5'");
  await click("#wait-limit");
  await click("#save-template");
  await fill("#model-name", "Rassegna di prova");
  await click("#model-create");
  await wait("!document.querySelector('#dialog').open");
  await click("#sequence .sequence-item .remove");
  await wait(
    "document.querySelectorAll('#sequence .sequence-item').length===2",
  );
  await click("#load-template");
  await wait(
    "document.querySelector('.model-action')?.textContent.includes('Rassegna di prova')",
  );
  await click(".model-action");
  await wait(
    "document.querySelectorAll('#sequence .sequence-item').length===3",
  );
  await click("#add-item");
  await wait("!!document.querySelector('#shelf .asset')");
  await click("[data-source=stock]");
  await wait("!!document.querySelector('#shelf .ready-media')");
  await fill("#asset-search", "Ripresa.jpg");
  await click("#shelf .asset button");
  await wait(
    "document.querySelectorAll('#sequence .sequence-item').length===4",
  );
  await click("#sequence .sequence-item:last-child .remove");
  await wait(
    "document.querySelectorAll('#sequence .sequence-item').length===3",
  );
  await click("#next");
  await wait(
    "document.body.dataset.view==='review' && document.querySelector('#finish') && !document.querySelector('#finish').disabled",
  );
  await click("#save-draft");
  await wait("!!document.querySelector('.draft-card')");
  if (remote) {
    const records = await fetch(remote + "/api/studio/library", {
      headers: { "X-Pin": pin },
    }).then((r) => r.json());
    const saved = records.find((p) => p.DraftStep === "review");
    assert.equal(saved.Name, "Proiezione di collaudo");
    assert.equal(
      saved.Sequence.find((s) => s.Design?.Title === "Intervallo in sala")
        .Design.Font,
      "mono",
    );
  }
  await click(".draft-card .open-project");
  await wait(
    "document.body.dataset.view==='review' && !document.querySelector('#finish').disabled",
  );
  await screen("03-verifica");
  await click("#finish");
  await wait(
    "document.body.dataset.view==='live' && !!document.querySelector('[data-command=test]')",
  );
  console.log(
    "Preparazione, importazione, grafica dei cartelli, durata del loop e verifica OK",
  );
  if (remote) {
    context = (await cmd("browsingContext.create", { type: "tab" })).context;
    await go("/diretta", remote);
    await wait("location.pathname==='/accesso'");
    await fill("#pin", pin);
    await click("#login button");
    await wait(
      "location.pathname==='/diretta' && !!document.querySelector('[data-command=test]')",
    );
    const associated = context;
    context = (await cmd("browsingContext.create", { type: "tab" })).context;
    await go("/diretta", remote);
    await wait(
      "location.pathname==='/diretta' && !!document.querySelector('[data-command=test]')",
    );
    await cmd("browsingContext.close", { context: associated });
    const forbidden = await run(
      "fetch('/api/studio/display',{method:'POST',headers:{'X-Pin':sessionStorage.getItem('intervallo-pin'),'X-Intervallo':'1','Content-Type':'application/json'},body:JSON.stringify({ID:''})}).then(r=>r.status)",
    );
    assert.equal(forbidden.value, 403);
    await go("/sale", remote);
    await wait("!document.querySelector('#rooms-secure').hidden && document.querySelector('#manage').hidden");
  }
  if (remote) {
    await go("/prepara/film?nuova", remote);
    await wait(
      "typeof document.querySelector('#pick-film')?.onclick==='function'",
    );
    await click("#pick-film");
    await click("#new-asset");
    await wait(
      "document.querySelector('#local-choice')?.textContent.includes('Carica dal dispositivo')",
    );
    const input = await run(selector("#upload-file"));
    await cmd("input.setFiles", {
      context,
      element: { sharedId: input.sharedId },
      files: [path.join(samples, "sala.mp4")],
    });
    await wait(
      "JSON.parse(sessionStorage.getItem('studio-draft')).p.Film.startsWith('import/')",
    );
    await go("/diretta", remote);
  }
  await wait(
    "document.querySelector('#retry-action [data-command=test]')?.textContent==='Prova lo stacco' && document.querySelector('#commands.launch-controls')?.children.length===1 && document.querySelector('#commands [data-command=start]')?.textContent==='Avvia'",
  );
  await click("[data-command=test]");
  await wait("document.querySelector('#phase').textContent==='Prima parte'");
  await wait("document.querySelector('#cabina [data-command=pause]')?.getBoundingClientRect().width>=44");
  await click("[data-command=pause]");
  await wait("document.querySelector('#phase').textContent==='Film in pausa'");
  await click("[data-c=seek]");
  await fill("#cabina .units .group:last-child input", "12");
  await click("[data-c=commit]");
  await wait("document.querySelector('#dialog-title').textContent.includes('Oltre lo stacco')");
  await click("#no");
  await run("document.querySelector('#cabina').scrollIntoView({block:'center'})");
  await screen("04a-cabina");
  await click("[data-c=close]");
  assert.equal(
    (await run("!!document.querySelector('[data-command=show-screen]')")).value,
    false,
  );
  await wait(
    "document.querySelector(\u0027#phase\u0027).textContent===\u0027Film in pausa\u0027",
  );
  await pause(5200);
  await wait("document.querySelector('#phase').textContent==='Film in pausa'");
  await click("[data-command=back10]");
  await wait("document.querySelector('#cue').textContent.includes('00:00')");
  await click("[data-command=forward10]");
  await click("#no");
  await click("[data-c=seek]");
  await fill("#cabina .units .group:last-child input", "06");
  await click("[data-c=commit]");
  await wait("document.querySelector('#cue').textContent.includes('00:06')");
  await click("[data-command=play]");
  await wait(
    "document.querySelector('#phase').textContent==='Cartello'",
    12000,
  );
  await wait(
    "document.querySelector('#phase').textContent==='Video in loop'",
    15000,
  );
  await click("[data-command=extend]");
  await wait(
    "document.querySelector('#counter').textContent.startsWith('01:')",
  );
  await click("[data-command=shorten]");
  await wait("!!document.querySelector('[data-command=resume]')", 15000);
  await pause(1300);
  await screen("04-ripresa");
  await click("[data-command=resume]");
  await wait("document.querySelector('#phase').textContent==='Seconda parte'");
  await click("[data-command=stop]");
  await wait(
    "document.querySelector('#dialog.confirmation')?.open && document.querySelector('#yes').textContent==='Termina prova' && document.querySelector('#yes use').getAttribute('href').endsWith('#stop-square') && document.activeElement.id==='no'",
  );
  await screen("04b-conferma");
  await click("#no");
  await wait("!document.querySelector('#dialog').open");
  await wait(
    "document.querySelector('#phase').textContent==='Proiezione terminata'",
    20000,
  );
  await wait(
    "document.querySelector('#retry-action [data-command=test]')?.textContent==='Ripeti la prova' && !document.querySelector('#commands [data-command=test]') && !!document.querySelector('#commands [data-command=start]')",
  );
  for (const width of [1440, 390, 320]) {
    await cmd("browsingContext.setViewport", {
      context,
      viewport: { width, height: 820 },
    });
    await run("window.scrollTo(0,0)");
    await wait(
      "document.documentElement.scrollWidth<=innerWidth && (()=>{const a=document.querySelector('#retry-action button').getBoundingClientRect(),b=document.querySelector('.remote-page-actions #full-action button').getBoundingClientRect();return Math.abs(a.top-b.top)<5 && a.right<=b.left})()",
    );
    if (width === 390) await screen("04c-ripeti-prova");
  }
  await click("#retry-action [data-command=test]");
  await wait(
    "document.querySelector('#phase').textContent==='Prima parte' && !document.querySelector('#retry-action button')",
  );
  await click("[data-command=stop]");
  await click("#yes");
  await wait("!!document.querySelector('#commands [data-command=start]')");
  await click("[data-command=start]");
  await wait(
    "document.querySelector('#cabina').hidden===false && !document.querySelector('#retry-action button')",
  );
  await wait(
    "document.querySelector('[data-command=stop]')?.getAttribute('aria-label')==='Termina proiezione'",
  );
  await click("[data-command=stop]");
  await wait(
    "document.querySelector('#yes')?.textContent==='Termina proiezione' && document.querySelector('#yes use').getAttribute('href').endsWith('#stop-square')",
  );
  await click("#yes");
  await wait(
    "document.querySelector('#commands [data-command=start]')?.textContent==='Avvia'",
  );
  console.log(
    "Telecomando LAN, PIN, prerogative host, proiezione e ripresa manuale OK",
  );
  context = desktop;
  await go("/");
  await wait(
    "document.querySelectorAll('[data-segment] .drag-grip').length===4",
  );
  const initialFile = (
    await run("document.querySelector('[data-segment] small').textContent")
  ).value;
  await run(
    "document.querySelector('[data-segment]').scrollIntoView({block:'center'})",
  );
  const points = JSON.parse(
    (
      await run(`JSON.stringify([...document.querySelectorAll('[data-segment] .drag-grip')].slice(0,2).map(el=>{
    const r=el.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};
  }))`)
    ).value,
  );
  await cmd("input.performActions", {
    context,
    actions: [
      {
        type: "pointer",
        id: "sequence-drag",
        parameters: { pointerType: "mouse" },
        actions: [
          { type: "pointerMove", ...points[0] },
          { type: "pointerDown", button: 0 },
          { type: "pointerMove", ...points[1], duration: 180 },
          { type: "pointerUp", button: 0 },
        ],
      },
    ],
  });
  await wait(
    "document.querySelectorAll('[data-segment] small')[1]?.textContent===" +
      JSON.stringify(initialFile),
  );
  assert.equal(
    (await run("document.activeElement?.classList.contains('drag-grip')"))
      .value,
    false,
  );
  await go("/");
  await wait(
    "document.querySelectorAll('[data-segment] small')[1]?.textContent===" +
      JSON.stringify(initialFile),
  );
  await go("/aspetto");
  await wait(
    "!document.querySelector('#widget-editor,.layout-proof') && document.querySelector('input[name=theme]:checked')?.value==='carta'",
  );
  for (const key of ["classica", "foulard", "fiocco", "cappello"]) {
    await click('input[name="room-icon"][value="' + key + '"]');
    await wait(
      "document.querySelector('.room-emblem img').src.endsWith('/" +
        key +
        ".png')",
    );
  }
  await wait(
    "Array.from(document.querySelectorAll('.room-card img')).every(img => img.naturalWidth > 0)",
  );
  assert.equal(
    (
      await run(
        "document.querySelectorAll('#sidebar .room img[data-room-icon]').length",
      )
    ).value,
    1,
  );
  assert.equal(
    (
      await run(
        "document.querySelectorAll('.crumb img,#sidebar .brand').length",
      )
    ).value,
    0,
  );
  assert.deepEqual(
    (
      await run(
        "Array.from(document.querySelectorAll('#navigation a use'), el => el.getAttribute('href').split('#')[1]).join(',')",
      )
    ).value,
    "home,archive,live,layout,folder,display,sliders,help",
  );
  await screen("04-icone-sala");
  await run(
    "document.querySelector('.look-panel').scrollIntoView({block:'center'})",
  );
  await screen("04d-aspetto");
  assert.equal(
    (await run("!!document.querySelector('#choose-cover')")).value,
    false,
  );
  await fill("#room", "Sala delle prove");
  await click("input[name=theme][value=notte]");
  await click("input[name=accent][value=petrolio]");
  await click("input[name=density][value=compatta]");
  await click(
    "#appearance button[type=submit],#appearance .form-footer .primary",
  );
  await wait(
    "location.pathname==='/' && [...document.querySelectorAll('.widget')].map(e=>e.dataset.widget).join(',')==='connection,show,sequence'",
  );
  assert.equal(
    (await run("document.documentElement.dataset.theme")).value,
    "notte",
  );
  await wait(
    "document.querySelector('.room-emblem img').src.endsWith('/cappello.png') && document.querySelector('link[rel=icon]').href.endsWith('/cappello.png')",
  );
  await cmd("browsingContext.setViewport", {
    context,
    viewport: { width: 390, height: 844 },
  });
  await wait("document.documentElement.scrollWidth===390");
  await wait(
    "getComputedStyle(document.querySelector('#sidebar')).visibility==='hidden'",
  );
  await screen("05-mobile");
  const longName = await run(`(async()=>{
    const el=document.querySelector('.rundown small file-name'),text=el.firstElementChild,original=text.textContent;
    text.textContent='Proiezione-con-un-nome-molto-lungo-'.repeat(9)+'.mp4';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const moving=el.hasAttribute('overflowing') && getComputedStyle(text).animationName==='name-sweep' && document.documentElement.scrollWidth===innerWidth;
    text.textContent=original;
    return moving;
  })()`);
  assert.equal(longName.value, true);
  await wait(
    "document.querySelectorAll('.rundown.sortable [data-segment] .tile-icon use').length>0",
  );
  await click("#menu");
  await click('#navigation a[href="/progetti"]');
  await wait("document.querySelectorAll('.library-card').length===1");
  await wait(
    "document.querySelector('.archive-cover').style.backgroundImage.includes('/api/studio/image')",
  );
  await run(
    "document.querySelector('.archive-cover').scrollIntoView({block:'center'})",
  );
  await wait(
    "(()=>{const r=document.querySelector('.archive-cover').getBoundingClientRect();return !!document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('.open-project')})()",
  );
  await click(".library-card .actions button:first-child");
  await wait(
    "document.querySelector('#name')?.value==='Proiezione di collaudo'",
  );
  await go("/progetti");
  await wait("document.querySelectorAll('.library-card').length===1");
  await click(".library-card .actions button:nth-child(2)");
  await wait(
    "document.querySelector('#name')?.value==='Copia di Proiezione di collaudo'",
  );
  await go("/guida");
  await wait(
    "typeof document.querySelector('#demo-guide')?.onclick==='function'",
  );
  await click("#demo-guide");
  await wait(
    "document.querySelector('#show-name')?.textContent==='Una sala al tramonto'",
  );
  await go("/progetti");
  await wait("document.querySelectorAll('.library-card').length===2");
  await click(".library-card.active [data-delete]");
  await wait(
    "document.querySelector('#dialog.confirmation')?.open && document.querySelector('.confirm-project strong').textContent==='Una sala al tramonto' && document.activeElement.id==='no'",
  );
  for (const width of [320, 390]) {
    await cmd("browsingContext.setViewport", {
      context,
      viewport: { width, height: 844 },
    });
    await wait(
      "(()=>{const d=document.querySelector('#dialog'),a=d.querySelector('#no'),b=d.querySelector('#yes');return d.scrollWidth<=d.clientWidth && Math.abs(a.offsetHeight-b.offsetHeight)<=1 && b.offsetHeight<=46})()",
    );
  }
  await screen("07-elimina-proiezione");
  await click("#no");
  assert.equal(
    (await run("document.querySelectorAll('.library-card').length")).value,
    2,
  );
  await click(".library-card.active [data-delete]");
  await click("#yes");
  await wait("document.querySelectorAll('.library-card').length===1");
  await click(".library-card button");
  await wait("document.querySelector('#dialog')?.open");
  await click("#yes");
  await wait(
    "document.querySelector('#show-name')?.textContent==='Proiezione di collaudo'",
  );
  await wait("!!document.querySelector('#full-action [data-command=full]')");
  await click("#full-action [data-command=full]");
  await wait(
    "document.querySelector('#confirm-message')?.textContent.includes('Circa')",
  );
  await click("#no");
  await run("window.dispatchEvent(new Event('offline'))");
  await wait(
    "document.querySelector('#room-strip.lost') && document.querySelector('[data-command=start]').disabled",
  );
  await run("window.dispatchEvent(new Event('online'))");
  await wait("!document.querySelector('[data-command=start]').disabled");
  for (const width of [320, 390, 768, 1024]) {
    await cmd("browsingContext.setViewport", {
      context,
      viewport: { width, height: 820 },
    });
    for (const route of [
      "/",
      "/aspetto",
      "/prepara/film",
      "/prepara/intervallo",
      "/prepara/verifica",
      "/postazione",
      "/diretta",
      "/guida",
      "/sale",
      "/libreria",
    ]) {
      await go(route);
      await wait(
        "document.querySelector('#side-role')?.textContent==='PC di proiezione'",
      );
      if (route === "/postazione" && remote)
        await wait("document.querySelector('#pair-qr')?.naturalWidth===256");
      if (route === "/sale")
        await wait("!!document.querySelector('#rooms .hall-card')");
      if (route === "/libreria")
        await wait("!!document.querySelector('#shelf .asset')");
      if (
        width === 390 &&
        ["/postazione", "/diretta", "/aspetto", "/sale", "/libreria"].includes(
          route,
        )
      )
        await screen("06-mobile-" + route.slice(1));
      assert.ok(
        (await run("document.documentElement.scrollWidth <= innerWidth")).value,
        route + " at " + width,
      );
    }
  }
  console.log(
    "Personalizzazione, libreria, demo e 40 combinazioni pagina/larghezza OK",
  );
  await go("/postazione");
  await wait(
    "document.querySelector('#engine')?.textContent.includes('Pronto')",
  );
  await click("#verify-engine");
  await wait(
    "document.querySelector('#engine')?.textContent.includes('Video di prova letto')",
  );
  if (remote) {
    await wait("!!document.querySelector('.paired-devices li button')");
    await click(".paired-devices li button");
    await click("#yes");
    await wait(
      "document.querySelector('.paired-devices ul')?.textContent.includes('Nessun dispositivo')",
    );
  }
  await click("#exit-server");
  await wait(
    "document.querySelector('#dialog.confirmation')?.open && document.querySelector('#yes')?.textContent==='Spegni' && parseFloat(getComputedStyle(document.querySelector('#confirm-message')).paddingBottom)>=20 && !document.querySelector('.confirm-project')",
  );
  await screen("08-spegni-server");
  await click("#no");
  await wait("!document.querySelector('#dialog').open");
  await click("#exit-server");
  await click("#yes");
  await wait("document.querySelector('h1')?.textContent==='Regia chiusa'");
  await Promise.race([
    new Promise((resolve) =>
      app.exitCode !== null ? resolve() : app.once("exit", resolve),
    ),
    pause(5000),
  ]);
  assert.equal(app.exitCode, 0);
  assert.deepEqual(errors, []);
  console.log("Test completato.");
  }
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.close();
  browser.kill();
  app.kill();
}
