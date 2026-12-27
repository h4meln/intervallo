import assert from "node:assert/strict";

// Firefox preload only. Pin the countdown to exact values and count Web Audio
// starts without playing a sound through the workstation speakers.
function simulateRooms() {
  window.beeps = 0;
  window.AudioContext = class {
    state = "running";
    currentTime = 0;
    async resume() {}
    createOscillator() {
      return {
        frequency: {},
        connect() {},
        start() {
          window.beeps++;
        },
        stop() {},
      };
    }
    createGain() {
      return { gain: { exponentialRampToValueAtTime() {} }, connect() {} };
    }
  };
  window.seconds = 61;
  window.own = 120;
  window.peerOnline = true;
  window.peerControl = true;
  window.recovery = false;
  const orig = window.fetch;
  function show(d, id, Room, Name, UntilCut) {
    d.Sound.Courtesy = window.courtesy || "";
    Object.assign(d.appearance, { Room });
    Object.assign(d.project, { Name, Cut: 300 });
    Object.assign(d.state, { Phase: "first", Position: 300 - UntilCut });
    Object.assign(d, {
      SessionID: "session-" + id,
      RoomID: id,
      UntilCut,
      Protected: true,
      PositionMS: 1000 * d.state.Position,
      DurationMS: 6480000,
      AudioName: "Audio #1",
    });
  }
  window.fetch = async (...args) => {
    const path = args[0];
    if (path === "/api/control") {
      if (window.lateStep) {
        window.lateCount = (window.lateCount || 0) + 1;
        const live = (await (await window.fetch("/api/status")).json()).live;
        live.Sequence++;
        live.Version++;
        live.project.Sequence[1].Kind = "video";
        Object.assign(live.state, {Manual:false, SegmentIndex:1});
        return Response.json({code:"step_advanced",error:"La scaletta è già passata al contenuto successivo.",live},{status:409});
      }
      window.sent = JSON.parse(args[1].body);
      return Response.json({});
    }
    const r = await orig(...args);
    if (path !== "/api/rooms" && path !== "/api/status") return r;
    const body = await r.json();
    if (path === "/api/rooms") {
      const local = body.rooms[0],
        peer = structuredClone(local);
      show(local.Data, body.self, "Sala 1", "Una sala al tramonto", window.own);
      show(
        peer.Data,
        "third",
        "Sala 3",
        "Il giardino delle meraviglie",
        window.seconds,
      );
      if (window.waitingStep !== undefined) {
        peer.Data.UntilCut = 0;
        Object.assign(peer.Data.state, {
          Phase: "segment",
          Manual: true,
          Minimum: window.waitMinimum,
          SegmentIndex: window.waitingStep,
        });
      }
      Object.assign(peer, {
        Online: window.peerOnline,
        Control: window.peerControl,
      });
      body.rooms.push(peer);
    } else if (window.recovery) {
      body.interrupted = {
        Project: body.project,
        State: { Phase: "second" },
        PositionMS: 19500,
        SessionID: "pending-01",
      };
    } else {
      show(
        body.live,
        body.live.RoomID,
        "Sala 1",
        "Una sala al tramonto",
        window.own,
      );
      if (window.minSeconds !== undefined) {
        body.live.project.Sequence = [
          {
            Kind: "image",
            File: "studio/Intervallo.jpg",
            Advance: "manual",
            MinWait: 10,
            MaxWait: 300,
          },
          {
            Kind: "image",
            File: "studio/Ripresa.jpg",
            Advance: "auto",
            Seconds: 5,
          },
        ];
        Object.assign(body.live.state, {
          Phase: "segment",
          Manual: true,
          Minimum: window.minSeconds,
          Remaining: 295,
          SegmentIndex: 0,
        });
        Object.assign(body.live, { UntilCut: 0, Elapsed: 5 });
      }
      if (window.outro) {
        body.live.AfterFilm=true;
        body.live.project.LeadOut=[{Kind:"image",File:"studio/Ripresa.jpg",Advance:"manual"}];
        Object.assign(body.live.state,{Phase:"outro",Manual:true,Minimum:window.finalMin || 0,Remaining:0,SegmentIndex:0});
        body.live.UntilCut=0;
        body.live.Mask=window.covered ? "black" : "";
      }
      body.state = body.live.state;
      body.project = body.live.project;
    }
    return Response.json(body);
  };
}

export async function checkOperator({
  go,
  run,
  wait,
  click,
  screen,
  size,
  fit,
  preload,
}) {
  await run(
    'sessionStorage.removeItem("intervallo-room-sounds");sessionStorage.removeItem("intervallo-room-events")',
  );
  await preload(simulateRooms);
  await go("/sale");
  const third = "document.querySelector('[data-room-id=third]')";
  await wait(third + "?.dataset.priority==='4'");
  await click("#sounds");
  await wait("window.beeps===1");
  await run("window.seconds=60");
  await wait(third + ".dataset.priority==='2' && window.beeps===2");
  await run("window.seconds=59");
  await wait(third + ".textContent.includes('59')");
  assert.equal((await run("window.beeps")).value, 2);
  await run("window.waitingStep=0;window.waitMinimum=5");
  await wait(third + ".textContent.includes('Attesa minima')");
  assert.equal((await run("window.beeps")).value, 2);
  await run("window.waitMinimum=0");
  await wait(
    third + ".textContent.includes('Attesa operatore') && window.beeps===3",
  );
  await run("window.waitingStep=1");
  await wait("window.beeps===4");
  await go("/diretta");
  await size(390, 844);
  await wait(
    "document.body.classList.contains('in-show') && !document.querySelector('#room-tools').hidden",
  );
  await wait(
    "document.querySelector('#live-sounds').checked && document.querySelector('#other-rooms').hidden",
  );
  assert.equal((await run("window.beeps")).value, 0);
  await wait("!!document.querySelector('[data-command=black]') && !document.querySelector('[data-command=courtesy]')");
  await run("window.courtesy='Grazie per la pazienza'");
  await wait("document.querySelector('[data-command=courtesy]')?.textContent==='Messaggio'");
  await run("window.courtesy=''");
  await wait("!document.querySelector('[data-command=courtesy]')");
  await run("window.seconds=60");
  const alert = "document.querySelector('#other-rooms a')";
  await wait(
    alert +
      "?.textContent.includes('Intervallo tra 60 secondi') && window.beeps===1",
  );
  await wait(alert + ".getAttribute('href')==='/diretta?room=third'");
  await wait(
    "!!document.querySelector('#room-strip #menu')?.offsetWidth && !document.querySelector('.page-head').offsetWidth",
  );
  await screen("telecomando-avviso");
  await fit();
  await run("window.seconds=59");
  await wait(alert + ".textContent.includes('59 secondi')");
  assert.equal((await run("window.beeps")).value, 1);
  await size(320, 680);
  await fit();
  await screen("telecomando-320");
  await run("window.peerOnline=false");
  await wait(
    alert +
      ".textContent.includes('Offline') && !" +
      alert +
      ".hasAttribute('href')",
  );
  await run("window.peerOnline=true;window.peerControl=false");
  await wait(alert + ".textContent.includes('Solo lettura')");
  await run("window.peerControl=true");
  await wait(alert + ".textContent.includes('Apri telecomando')");
  await click("#other-rooms a");
  await wait(
    "location.search==='?room=third' && document.querySelector('#room-name').textContent==='Sala 3'",
  );
  await run("window.peerControl=false");
  await wait("document.querySelector('[data-c=seek]').disabled && document.querySelector('[data-c=stop]').disabled");
  await run("window.peerControl=true");
  await wait("!document.querySelector('[data-c=seek]').disabled");
  await run("window.own=48;window.seconds=50");
  await wait(
    "document.querySelectorAll('#other-rooms a').length===1 && " +
      alert +
      ".getAttribute('href')==='/diretta' && " +
      alert +
      ".textContent.includes('Sala 1')",
  );
  await fit();
  await size(1366, 920);
  await wait("!!document.querySelector('.topbar #menu')");
  await screen("telecomando-multisala");
  await go("/diretta");
  await size(390, 844);
  await run("window.minSeconds=5");
  await wait(
    "document.querySelector('[data-command=next]')?.disabled && document.querySelector('#timer-label').textContent.includes('disponibile') && !document.querySelector('[data-command=shorten]')",
  );
  await screen("step-locked");
  await fit();
  await run("window.minSeconds=0");
  await wait(
    "!document.querySelector('[data-command=next]').disabled && document.querySelector('#timer-label').textContent.includes('automatico')",
  );
  await screen("step-ready");
  // Auto-advance won the race. Apply the server's view without replaying next.
  await run("window.lateStep=true");
  await click("[data-command=next]");
  await wait("document.querySelector('.toast[data-type=info]')?.textContent.includes('già passata') && document.querySelector('#phase').textContent==='Video in loop'");
  await click(".toast[data-type=info] .toast-close");
  await wait("document.querySelector('#phase').textContent==='Attesa operatore'");
  assert.equal((await run("window.lateCount")).value, 1);
  await run("window.lateStep=false");
  // Hold a stale poll across a command. The returned state must appear
  // immediately even when the next GET has not reached the browser yet.
  await run(`(()=>{
    const fetchBefore=window.fetch;
    window.fetch=async (...args)=>{
      if (args[0]==="/api/control" && window.releasePoll) {
        const live=structuredClone(window.heldState);
        live.Sequence++;
        live.Version++;
        Object.assign(live.state,{Phase:"first",Manual:false,Minimum:0});
        window.advances=(window.advances||0)+1;
        return Response.json({ok:true,live});
      }
      const res=await fetchBefore(...args);
      if (args[0]!=="/api/status") return res;
      window.heldState=(await res.clone().json()).live;
      await new Promise(resolve=>{window.releasePoll=()=>{window.fetch=fetchBefore;resolve()}});
      return res;
    };
  })()`);
  await wait("!!window.releasePoll");
  await click("[data-command=next]");
  await wait("window.advances===1 && !!document.querySelector('[data-command=pause]')",2000);
  await run("window.releasePoll();window.outro=true;window.finalMin=3");
  await wait("document.querySelector('[data-command=next]')?.disabled && document.querySelector('#phase').textContent.includes('Dopo il film')");
  await run("window.finalMin=0");
  await wait("document.querySelector('[data-command=next]')?.textContent.includes('Concludi proiezione') && !document.querySelector('[data-command=next]').disabled");
  await wait("document.querySelector('#rundown .current')?.textContent.includes('dopo il film')");
  await screen("dopo-film-telecomando");
  await click("[data-command=next]");
  await wait("document.activeElement.id==='no'");
  await click("#no");
  await run("window.covered=true");
  await wait("document.querySelector('[data-command=return]')?.textContent.includes('Torna alla scaletta')");
  await run("window.recovery=true");
  await wait("!!document.querySelector('[data-command=discard-recovery]')");
  await click("[data-command=discard-recovery]");
  await wait("document.activeElement.id==='no'");
  await click("#no");
  await wait("!document.querySelector('#dialog').open && !window.sent");
  await size(360, 780);
  await click("[data-command=discard-recovery]");
  await screen("abbandona-recupero");
  await click("#yes");
  await wait(
    "window.sent?.Command==='discard-recovery' && window.sent.RecoveryID==='pending-01'",
  );
  await fit();
  console.log(
    "Avvisi 61/60/59 su entrambe le pagine, passaggio di sala, conferma e annullamento recupero OK.",
  );
}
