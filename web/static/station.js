import {
  $,
  esc,
  icon,
  boot,
  api,
  action,
  notice,
  confirmAction,
} from "./core.js";
import { stepper } from "./controls.js";
boot(async (data, access) => {
  async function engine(probe = false) {
    const status = $("#engine");
    status.classList.remove("ready");
    status.textContent = probe
      ? "Apertura del video di prova con LibVLC…"
      : "Rilevamento di VLC…";
    status.setAttribute("aria-busy", "true");
    try {
      const result = await api("studio/engine" + (probe ? "?probe=1" : ""));
      const time = new Date().toLocaleTimeString("it-IT");
      status.textContent = result.ready
        ? (probe ? "Video di prova letto alle " + time + " · " : "Pronto · ") +
          result.detail
        : result.detail;
      $("#get-vlc").hidden = result.ready;
      status.classList.toggle("ready", result.ready);
    } finally {
      status.removeAttribute("aria-busy");
    }
  }
  $("#verify-engine").onclick = (e) =>
    action(e.currentTarget, () => engine(true));

  const box = $("#connection");
  if (access.local) {
    $("#background-server").hidden = false;
    $("#exit-server").onclick = (e) =>
      action(e.currentTarget, async () => {
        if (
          !(await confirmAction(
            "Spegnere il server della sala?",
            "I dispositivi collegati verranno disconnessi. Per riaprire la regia potrai avviare di nuovo Intervallo.",
            "Spegni",
            "power",
          ))
        )
          return;
        await api("shutdown", {});
        $("#main").innerHTML =
          '<section class="panel"><h1>Regia chiusa</h1><p>Puoi chiudere questa scheda. Per una nuova proiezione, avvia Intervallo sul PC di sala.</p></section>';
      });
    box.innerHTML =
      '<p>Inquadra il QR da un telefono sulla stessa rete o apri l’indirizzo sul secondo PC.</p><small>PIN di associazione</small><p class="pin">' +
      esc(access.pin) +
      "</p>";
    const urls = access.urls || [];
    const addresses = document.createElement("div");
    box.append(addresses);
    setInterval(async () => {
      try {
        const a = await api("access");
        if (JSON.stringify(a.urls || []) !== JSON.stringify(urls)) {
          urls.splice(0, urls.length, ...(a.urls || []));
          showAddresses();
        }
      } catch {}
    }, 5000);
    function showAddresses() {
      const selected = $("#pair-address")?.value;
      addresses.replaceChildren();
      if (!urls.length)
        addresses.insertAdjacentHTML(
          "beforeend",
          "<p>Collega il PC a una rete privata per visualizzare il suo indirizzo.</p>",
        );
      if (urls.length) {
        const section = document.createElement("div");
        section.className = "pairing";
        section.innerHTML =
          '<img id="pair-qr" width="148" height="148" alt="QR per aprire il telecomando sul telefono"><div><label>Indirizzo della sala<select id="pair-address"></select></label><p>Lo stesso browser ricorderà la sala anche dopo il riavvio.</p><button class="button" id="copy-address"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#copy"></use></svg>Copia indirizzo</button></div>';
        addresses.append(section);
        const field = $("#pair-address");
        urls.forEach((url) => field.add(new Option(url, url)));
        if (urls.includes(selected)) field.value = selected;
        const update = () =>
          ($("#pair-qr").src =
            "/api/studio/qr?address=" + encodeURIComponent(field.value));
        field.onchange = update;
        update();
        $("#copy-address").onclick = async () => {
          try {
            await navigator.clipboard.writeText(field.value);
            notice("Indirizzo copiato.");
          } catch {
            notice("Indirizzo da copiare: " + field.value);
          }
        };
      }
    }
    showAddresses();
    const devices = document.createElement("section");
    devices.className = "paired-devices";
    devices.innerHTML =
      '<div class="subhead"><h3>Dispositivi associati</h3><button type="button" class="icon-btn" aria-label="Aggiorna elenco">' +
      icon("reset") +
      "</button></div><ul></ul>";
    box.append(devices);
    async function refresh() {
      const list = await api("studio/devices");
      const rows = devices.querySelector("ul");
      rows.replaceChildren();
      if (!list.length) {
        rows.innerHTML = "<li>Nessun dispositivo associato.</li>";
        return;
      }
      for (const device of list) {
        const label = device.Name || "Dispositivo associato";
        const code = device.ID.slice(0, 6).toUpperCase();
        const row = document.createElement("li");
        row.innerHTML =
          "<div><strong>" +
          esc(label) +
          "</strong><small>" +
          esc(code) +
          " · Associato fino alla revoca" +
          '</small></div><button class="button subtle" type="button">' +
          icon("unlink") +
          "Scollega</button>";
        const remove = row.querySelector("button");
        remove.setAttribute("aria-label", "Scollega " + label + " " + code);
        remove.onclick = () =>
          action(remove, async () => {
            if (
              !(await confirmAction(
                "Scollegare " + label + "?",
                "Solo il dispositivo " +
                  code +
                  " dovrà inserire di nuovo il PIN.",
                "Scollega dispositivo",
                "unlink",
              ))
            )
              return;
            await api("studio/unpair", { ID: device.ID });
            await refresh();
            notice("Dispositivo scollegato.");
          });
        rows.append(row);
      }
    }
    const refreshButton = devices.querySelector(".icon-btn");
    refreshButton.onclick = () => action(refreshButton, refresh);
    await refresh();
  } else {
    box.innerHTML =
      "<p>Questo dispositivo è associato. Codice per riconoscerlo sul PC di sala: <strong>" +
      esc(access.deviceCode || "—") +
      "</strong>.</p>";
    $("#storage-tools").hidden = true;
  }
  if (access.local) {
    const { devices, output } = await api("sound");
    $("#sound-config").hidden = false;
    $("#output").add(new Option("Predefinita di Windows", ""));
    for (const d of devices || []) $("#output").add(new Option(d.Name, d.ID));
    if (output.Device && !(devices || []).some((d) => d.ID === output.Device))
      $("#output").add(new Option("Uscita scollegata", output.Device));
    $("#output").value = output.Device;
    $("#reference").append(
      stepper(
        "Volume di riferimento",
        output.Volume,
        0,
        100,
        "Volume %",
        (v) => (output.Volume = v),
      ),
    );
    const message = $("#courtesy");
    message.value = output.Courtesy;
    function previewCourtesy() {
      const line = $("#courtesy-preview span");
      const text = message.value.trim().replace(/\s+/g, " ");
      line.textContent = text;
      $("#courtesy-preview").classList.toggle("blank", !text);
      message.setCustomValidity(
        text ? "" : "Inserisci il messaggio da mostrare al pubblico.",
      );
      line.style.setProperty(
        "--size",
        text.length > 105 ? "3cqi" : text.length > 64 ? "3.7cqi" : "4.4cqi",
      );
    }
    message.oninput = previewCourtesy;
    previewCourtesy();
    $("#on-fail").checked = output.UseCourtesy;
    for (const b of [$("#tone"), $("#save-sound")])
      b.onclick = () =>
        action(b, async () => {
          const test = b.id === "tone";
          if (!message.reportValidity()) return;
          const c = {
            ...output,
            Device: $("#output").value,
            Courtesy: $("#courtesy").value,
            UseCourtesy: $("#on-fail").checked,
          };
          if (
            c.Device !== output.Device &&
            !(await confirmAction(
              "Cambiare uscita audio?",
              $("#output").selectedOptions[0].textContent,
              "Conferma uscita",
              "volume",
            ))
          )
            return;
          await api("sound", { Output: c, Action: test ? "test" : "save" });
          if (!test) Object.assign(output, c);
          notice(
            test
              ? "Prova conclusa. Verifica di aver sentito il segnale."
              : "Impostazioni della sala salvate.",
          );
        });
  }
  const screens = await api("studio/displays");
  $("#screens").innerHTML =
    '<option value="">Schermo principale di Windows</option>' +
    screens
      .map(
        (d) =>
          '<option value="' +
          esc(d.ID) +
          '">' +
          esc(d.Name) +
          " · " +
          d.Width +
          " × " +
          d.Height +
          "</option>",
      )
      .join("");
  if (data.display && !screens.some((d) => d.ID === data.display))
    $("#screens").add(new Option("Schermo scollegato", data.display));
  $("#screens").value = data.display;
  $("#screens").disabled = !access.local;
  $("#save-screen").hidden = !access.local;
  $("#save-screen").onclick = (e) =>
    action(e.currentTarget, async () => {
      await api("studio/display", { ID: $("#screens").value });
      notice("Uscita di proiezione salvata.");
    });
  function roots(list) {
    $("#roots").innerHTML = list.length
      ? list
          .map(
            (r) =>
              '<li><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#folder"></use></svg>' +
              esc(r) +
              "</li>",
          )
          .join("")
      : "<li>Nessuna cartella autorizzata. Puoi già importare file durante la preparazione.</li>";
  }
  roots(data.roots);
  async function authorize(path) {
    if (!path) return;
    await api("storage", { Path: path });
    roots((await api("status")).roots);
    notice("Cartella autorizzata.");
    $("#root-path").value = "";
  }
  $("#pick-root").onclick = (e) =>
    action(e.currentTarget, async () => {
      const { path } = await api("pick-folder", {});
      await authorize(path);
    });
  $("#root-form").onsubmit = (e) => {
    e.preventDefault();
    action(e.submitter, () => authorize($("#root-path").value));
  };
  await engine();
});
