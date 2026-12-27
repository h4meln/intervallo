import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

export async function checkCollection({
  go, run, wait, click, fill, pause, screen, viewport, samples, testDir, choose, remote, pin, upload,
}) {
  const film = path.join(testDir,"FILM");
  const sub = path.join(film,"Rassegna & autori");
  const posters = path.join(testDir,"Locandine");
  const value = async expression => (await run(expression)).value;
  const has = (selector) => wait("!!document.querySelector(" + JSON.stringify(selector) + ")");
  const fit = async () => assert.equal(await value("document.documentElement.scrollWidth <= innerWidth"),true);
  const connect = async (directory) => {
    await click("#new-asset");
    await has("#dialog[open] .media-picker");
    assert.equal(await value("!!document.querySelector('#dialog .content-choices')"),false);
    await click(".network-choice summary");
    await fill("#root-path", directory);
    await click("#root-form button");
    await has("#shelf .recent-asset.folder-card");
    await wait("!document.querySelector('#dialog').open");
  };
  await fs.mkdir(sub,{recursive:true});
  await fs.mkdir(posters);
  await fs.copyFile(path.join(samples,"sala.mp4"),path.join(sub,"Film della domenica.mp4"));
  await fs.copyFile(path.join(samples,"intervallo.jpg"),path.join(film,"Locandina.jpg"));
  await fs.copyFile(path.join(samples,"sala.mp4"),path.join(film,"Film.mp4"));
  await fs.writeFile(path.join(film,"nascosto.txt"),"test");
  await go("/postazione");
  await viewport(1366,860);
  await has("#screens");
  assert.equal(await value("!!document.querySelector('#root-form, #roots')"),false);
  await go("/libreria");
  await has("#shelf .empty-shelf");
  await click("#new-asset");
  await has("#dialog[open] #root-form");
  await screen("library-add");
  await click("#dismiss");
  await connect(film);
  await connect(posters);
  await connect(samples);
  await wait("document.querySelectorAll('#shelf .folder-card').length===3");
  assert.equal(await value("document.querySelectorAll('#shelf [data-file]').length"),0);
  await screen("library-folders");
  await click('[data-folder="0/"] .folder-open');
  await has('#shelf [data-file="0/Film.mp4"]');
  assert.equal(await value("document.querySelectorAll('#shelf .asset').length"),3);
  assert.equal(await value("!!document.querySelector('#shelf .folder-detach')"),false);
  await wait("!!document.querySelector('#shelf img')?.naturalWidth");
  await screen("library-contents");
  await click(".folder-open");
  await has('#shelf [data-file="0/Rassegna & autori/Film della domenica.mp4"]');
  await click(".asset-path button:nth-child(2)");
  await has('#shelf [data-file="0/Film.mp4"]');
  await click(".asset-path button");
  await has("#shelf .folder-detach");
  await click('[data-source="stock"]');
  await has("#shelf .ready-media");
  assert.equal(await value("document.querySelector('#dialog').open"),false);
  assert.equal(await value("!!document.querySelector('#shelf .folder-card')"),false);
  await click("[data-shelf=models]");
  await has("#shelf .stock-card");
  await screen("library-models");
  await click("#shelf .stock-card");
  await has("#design-form");
  await fill("#card-title","Benvenuti in sala");
  await click("#design-form .primary");
  await has("#shelf .recent-asset");
  await click("[data-shelf=videos]");
  await has("[data-stock-video=countdown]");
  await click("[data-stock-video=countdown]");
  await fill("#leader-length input","7");
  await click("#leader-form .primary");
  await has('#shelf [data-file="studio/Conto alla rovescia 7 s.mp4"]');
  await pause(450);
  await screen("library-videos");
  await viewport(375,810);
  await pause(180);
  await fit();
  await screen("library-videos-mobile");
  await click("[data-source=stock]");
  await has('[data-folder="0/"]');
  await fit();
  assert.equal(await value("!!document.querySelector('#shelf [data-file]')"),false);
  assert.equal(await value("!!document.querySelector('#shelf [data-folder=\"import/\"]')"),false);
  await screen("library-folders-mobile");
  await fit();
  await click("#new-asset");
  await has("#dialog[open] .media-picker");
  await click(".network-choice summary");
  await screen("library-add-mobile");
  await click('#files .pick-entry:nth-child(2)');
  await wait("document.querySelector('#files').textContent.includes('Film.mp4') && document.querySelector('#files').textContent.includes('Locandina.jpg')");
  await fill("#filter","Locandina");
  await click("#files .pick-entry");
  await has('#shelf [data-file="0/Locandina.jpg"].recent-asset');
  await click(".asset-path button");
  await has('[data-folder="0/"]');
  await click('[data-folder="0/"] .folder-detach');
  await has("#dialog.confirmation[open]");
  await screen("library-detach");
  await click("#no");
  await wait("!document.querySelector('#dialog').open");
  await click('[data-folder="0/"] .folder-detach');
  await click("#yes");
  await wait("document.querySelectorAll('#shelf .folder-card').length===2");
  await fs.access(path.join(film,"Film.mp4"));
  await connect(film);
  await has('[data-folder="0/"]');
  await viewport(320,740);
  await fit();
  await click("[data-source=stock]");
  await has("#shelf .ready-media");
  await fit();
  await click("[data-source=stock]");
  await has("#shelf .folder-card");
  await viewport(1280,860);
  if (process.env.STUDIO_NATIVE_FILES) {
    for (const name of ["intervallo.jpg","sala.mp4"]) {
      await click("#new-asset");
      await has("#dialog[open] .media-picker");
      await choose(path.join(samples,name));
      await has('#shelf [data-file^="linked/"].recent-asset');
      assert.ok(await value("document.querySelector('.recent-asset').dataset.file.endsWith("+JSON.stringify(name)+")"));
    }
    await wait("document.querySelectorAll('#shelf [data-file]').length===2");
    await screen("library-mixed");
  }
  await viewport(375,810);
  await go("/prepara/film");
  await wait("typeof document.querySelector('#pick-film')?.onclick==='function'");
  await click("#pick-film");
  await has('#dialog [data-folder="0/"]');
  await click('[data-folder="0/"] .folder-open');
  await has('#shelf [data-file="0/Film.mp4"]');
  assert.equal(await value("!!document.querySelector('#shelf img')"),false);
  await click("#shelf .folder-open");
  await has('#shelf .asset .primary');
  await click("#shelf .asset .primary");
  await wait("!document.querySelector('#dialog').open && document.body.textContent.includes('Film della domenica.mp4')");
  if (remote) {
    await go("/libreria", remote);
    await wait("location.pathname==='/accesso'");
    await fill("#pin",pin);
    await click("#login button");
    await has('[data-folder="0/"]');
    assert.equal(await value("!!document.querySelector('.folder-detach')"),false);
    assert.equal(await value("document.querySelector('#shelf').textContent.includes('intervallo-test-')"),false);
    await click('[data-folder="0/"] .folder-open');
    await has('#shelf [data-file="0/Locandina.jpg"]');
    await click("#new-asset");
    await has("#upload-file");
    assert.equal(await value("!!document.querySelector('#root-form, #add-source')"),false);
    for (const file of ["ripresa.jpg","sala.mp4"]) {
      await upload(path.join(samples,file));
      await has("#shelf [data-file^='import/'].recent-asset");
      await wait("document.querySelector('.recent-asset')?.dataset.file.endsWith("+JSON.stringify(file)+")");
      if (file==="ripresa.jpg") {
        await click("#new-asset");
        await has("#dialog[open] #upload-file");
      }
    }
    await wait("document.querySelectorAll('#shelf [data-file]').length===2");
    await fit();
    await screen("library-imports-mobile");
    console.log("Accesso dalla rete, permessi e caricamento di immagini e video verificati.");
  }
}
