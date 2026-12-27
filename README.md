# Intervallo

Regia di proiezione per Windows x64. Il computer di sala riproduce il film con LibVLC e ospita le pagine usate dagli operatori sulla rete locale.

**Versione 0.16.0** · Installa la stessa versione su tutti i PC di sala per usare la ricerca in rete. Puoi riutilizzare la [scheda della prova in sala](PROVA-IN-SALA.md) della serie precedente.

Nella preparazione, **Dopo il film** raccoglie i video e i cartelli da mostrare alla fine della proiezione. Puoi riordinarli e scegliere il passaggio a tempo o su comando per ciascuno. Con una pausa attiva, la sezione si trova sotto la barra **Seconda parte del film**. Senza pausa si trova sotto **Film intero**. Lo stop volontario chiude lo spettacolo senza avviare i contenuti finali. I progetti esistenti mantengono la scaletta già salvata.

## Prima prova

1. Sul PC collegato al proiettore installa VLC 3 a 64 bit e avvia **Intervallo.exe**.
2. In **Guida rapida** scegli **Apri la demo**, poi **Prova lo stacco**. Il breve film e i due cartelli sono inclusi.
3. Al cartello finale premi **Riprendi film**. La prova sullo schermo principale si apre in finestra. Per la proiezione a pieno schermo scegli **Avvia**.
4. Per usare il telefono, inquadra il QR di **Collegamento remoto** nella panoramica del PC di sala e inserisci il PIN al primo accesso. Su un secondo PC puoi aprire l’indirizzo indicato in **Postazione**. Se Windows chiede l’accesso alla rete, consenti la rete privata della sala.

Sul PC di proiezione si apre una finestra di Intervallo con un proprio profilo WebView2. Se la finestra non riesce a caricare la regia, puoi riprovare o aprire l’indirizzo nel browser. Il server resta nell’area di notifica di Windows anche dopo la chiusura della finestra o del pannello dettagli. Un secondo avvio riapre la stessa regia. A proiezione ferma scegli **Postazione → Spegni** sul PC host. Puoi anche fare clic destro sull’icona accanto all’orologio e scegliere **Esci da Intervallo…**.

## Postazione e aggiornamenti

Sul PC di proiezione apri **Postazione → Uscita di proiezione** per scegliere lo schermo e controllare LibVLC. **Verifica motore** apre il filmato di prova e ne legge la durata. Se il motore manca, la scheda mostra il problema e il collegamento per scaricare VLC.

**Verifica aggiornamenti** confronta la versione installata con l’ultima [release stabile su GitHub](https://github.com/h4meln/intervallo/releases/latest). La regia esegue il controllo all’apertura sul PC di sala e ogni 12 ore mentre la pagina è visibile. Il server condivide il risultato tra le schede e riprova dopo 15 minuti in caso di errore. La richiesta comunica la versione di Intervallo a GitHub e non contiene il PIN, i percorsi o i dati delle proiezioni.

Un avviso porta alla sezione **Aggiornamenti**. Durante la proiezione o il recupero gli avvisi restano sospesi. Per aggiornare, scegli **Scarica per Windows**. A proiezione ferma usa **Server della sala → Spegni** e avvia il nuovo eseguibile. L’installazione resta manuale e le funzioni di sala sono disponibili anche senza Internet.

## Preparare uno spettacolo

In **Le proiezioni**, un archivio vuoto apre il primo passaggio. Con **Salva bozza** crei una scheda condivisa anche prima di scegliere il film. Qualunque operatore associato può riprendere la preparazione dal passaggio salvato. Il controllo finale rende la proiezione disponibile al telecomando.

## Libreria e repertorio

**Libreria → Aggiungi contenuti** apre direttamente il selettore per immagini e video.

- **Collega da questo PC** apre il selettore Windows e conserva un riferimento al singolo file, senza copiarlo.
- **Collega cartella** mostra una scheda con il nome della cartella. Per un NAS puoi anche scegliere **Usa un percorso di rete** e inserire un percorso come `\\server\cinema`. I dispositivi associati potranno consultare i contenuti compatibili, comprese le sottocartelle. I file vengono letti quando apri la cartella.
- **Carica dal dispositivo** copia un singolo file dal secondo PC o dal telefono in **Importati**. Per un file già disponibile sulla rete, apri la cartella della sala.

Sul PC di proiezione, a sala ferma, usa il cestino sulla scheda e conferma **Scollega cartella**. Gli originali restano sul disco. Le proiezioni che usavano quel collegamento potranno riutilizzarlo quando ricollegherai lo stesso percorso. Per sostituire un singolo riferimento usa il filtro **Da ricollegare** nella pagina iniziale della Libreria. Un file collegato separatamente conserva il proprio accesso.

**Repertorio** apre una vista separata con i cartelli pronti, quelli personalizzabili, i video e i modelli di scaletta. Puoi creare varianti e conti alla rovescia da 1 a 60 secondi anche offline. **I miei file** ti riporta alle cartelle.

Durante la preparazione, la scelta di film, copertina e contenuti apre la stessa libreria. La ricerca del film mostra i video e quella della copertina mostra le immagini. Puoi aggiungere file senza uscire dalla preparazione.

## Film e scaletta

In **Trova la scena nel film**, passa sulla barra per vedere il fotogramma, fai clic per selezionarlo oppure premi **Metà esatta**. Con **Zoom 10 s** puoi affinare il punto a passi di un decimo di secondo. Fai clic sul tempo per inserire una posizione precisa o su **Prova gli ultimi 3 s** per ascoltare e vedere il passaggio. Conferma con **Usa questo punto**. I fotogrammi sono disponibili per i formati leggibili dal browser. Puoi sempre inserire il tempo con i campi ore, minuti e secondi.

In **Prima del film** e nella **Scaletta della pausa** usa **Aggiungi contenuto** per inserire un elemento, il + sull’anteprima per sostituirlo e la maniglia per spostarlo. Le impostazioni seguono l’elemento anche quando lo sposti nell’altra sezione o lo salvi in un modello.

- **Automatico** fa avanzare la scaletta dopo la durata impostata. Per un video viene proposta la durata del file.
- **Manuale** lascia il contenuto in sala fino al comando dell’operatore. L’**attesa minima** blocca il pulsante fino allo scadere. L’**attesa massima** fa avanzare la scaletta anche senza comando. Puoi attivarle indipendentemente. Entrambe decorrono dall’inizio dell’attesa. Per esempio, con un minimo di 30 secondi e un massimo di 2 minuti, puoi proseguire da 00:30 e la regia avanza da sola a 02:00.
- Se il conto alla rovescia è manuale e senza ripetizione, viene eseguito una volta e poi rimane un cartello. Le attese partono da quel momento.
- In alto nel **Telecomando**, **Prova completa** abbrevia la scaletta e avanza automaticamente anche sui passaggi manuali. Per verificare le attese dell’intervallo usa **Prova lo stacco**, che inizia cinque secondi prima della pausa. Per il prefilm usa **Avvia** a sala vuota.
- Se premi **Avanti** proprio mentre scade il tempo, il telecomando mostra il contenuto già in corso. Il clic resta legato al contenuto precedente per evitare di saltarne due. Per saltare anche il nuovo contenuto, controlla la sequenza e premi di nuovo il pulsante.

Le scalette precedenti conservano la regola di ripresa sull’ultimo elemento. Gli altri contenuti rimangono a tempo finché non cambi la modalità.

Durante la proiezione, nel **Telecomando** trovi la console **Cabina**. Trascina la pellicola o premi **Vai a un punto**. Su desktop puoi confrontare la posizione in sala con l’anteprima. Sul telefono, durante la ricerca, l’orario della sala rimane sopra il tasto pausa. Puoi usare **Metà esatta**, **Zoom 10 s**, i campi numerici e i tasti da un decimo di secondo. Fino alla conferma il film mantiene il suo stato. Pausa, muto, oscuramento e messaggio agiscono subito sulla sala.

Con **Segna punto** salvi la posizione corrente. Tocca l’orario per riaprirlo oppure la × per cancellarlo. Se manca un segnalibro manuale, dopo un salto confermato trovi il punto precedente. Il segnalibro vale per la scheda, la sala e la sessione correnti. Per un salto che raggiunge o supera lo stacco, anche con **+10 s**, scegli **Fai l’intervallo**, **Salta l’intervallo** o **Annulla**. Con **Fai l’intervallo** il film riprenderà dal punto scelto.

Il PC di sala prepara in background una pellicola di dodici fotogrammi dei film locali. Conserva solo l’ultima in `cabina.bin` nella cartella dei dati. Il coordinatore riceve la pellicola della sessione tramite il collegamento fra sale. Le immagini campionate sono indicative. Il collegamento diretto può mostrare anche il fotogramma della destinazione se il browser legge il film. Se la pellicola manca, la scala graduata e i campi numerici rimangono disponibili.

Dopo **Termina proiezione** il telecomando indica **Chiusura in corso…** finché il lettore si chiude e la regia salva la fine della sessione. Attendi che torni disponibile **Avvia**. Se appare **Verifica collegamento…**, i comandi restano sospesi finché la sala risponde con lo stato aggiornato.

**Oscura** (F10) mostra sempre uno schermo nero. In **Postazione → Schermo di cortesia**, lascia vuoto **Messaggio in sala** per mantenere il nero anche in caso di errore. È l’impostazione predefinita. Se salvi un testo, nel telecomando si attiva **Messaggio**. La scritta appare bianca e centrata sul nero. Puoi attivarla anche in caso di errore con l’apposito interruttore.

## Impostazioni di proiezione

- In **Film e stacco** scegli **Programmato**, **Su comando** o **Nessuno**. Il prefilm è disponibile in tutte le modalità. Per rivedere una scena alla ripresa, disattiva **Riprendi dallo stesso punto** e seleziona un secondo tempo. Lo zero indica l’inizio. Se la ripresa supera lo stacco, controlla il salto prima di confermare. Quando anticipi una pausa programmata, il film riprende dalla posizione effettiva. Puoi annullare l’anticipo durante la pausa.
- Scegli audio e sottotitoli durante la preparazione. In **Postazione** imposta l’uscita, il volume del lettore e il testo di cortesia. Il test audio emette un breve segnale. La verifica campiona i punti del film, controlla le immagini e le clip e propone la copia locale dei contenuti di rete. Una verifica a campione non garantisce l’integrità di tutto il film.
- **Salva in archivio** permette di preparare un altro spettacolo durante la diretta. **Salva e seleziona** aggiorna anche la sala ferma. Per riusare i contenuti, salva la scaletta come modello oppure scegli dalla **Libreria**. Rimuovere una voce dalla libreria conserva l’originale. Le anteprime e le importazioni sono limitate in diretta.
- **Prova completa** abbrevia la scaletta in memoria e si conclude automaticamente. La destinazione è quella indicata prima della conferma. La prova sullo schermo principale si apre in finestra. Per provare il vero stacco senza accelerare la pausa usa **Prova lo stacco**.

### Continuità

In **Postazione → Schermo di cortesia** puoi leggere un’anteprima del messaggio mentre scrivi. Premi **Salva** prima di avviare lo spettacolo. Il comando **Oscura** copre lo schermo con nero RGB (0, 0, 0). La luminosità del nero in sala dipende anche dal proiettore.

Usa **F8** per la pausa, **F9** per continuare e **F10** per oscurare dalla finestra di proiezione o dalla regia locale. In caso di errore gestito il lettore mantiene la finestra, silenzia il suono e mostra il nero o il testo configurato. Per uscire dalla protezione verifica il tempo e conferma **Torna al film**. Chiudendo la finestra di proiezione o terminando l’intero processo il desktop può diventare visibile.

Al riavvio controlla il riquadro di recupero nel telecomando. Con **Riprendi** la regia controlla il film e i contenuti che serviranno da quel momento. Puoi anche scegliere un punto. **Ricomincia** verifica l’intero spettacolo. La copertina è facoltativa e, se manca, viene mostrata quella predefinita.

Per passare a un altro spettacolo, premi **Abbandona recupero** e conferma. La regia cancella solo il punto di recupero. Restano i file, i progetti e la selezione attuale. Se il film è cambiato ricollegalo e verificalo. Le prove sono escluse. Una proiezione conclusa o fermata con conferma chiude il recupero. Alla perdita del collegamento la sala prosegue, i comandi sul dispositivo si sospendono e il telefono rilegge lo stato quando torna online. In caso di esito incerto controlla la fase prima di intervenire.

### Regia multisala facoltativa

Apri **Le mie sale** sul PC coordinatore e premi la matita sulla scheda della sala. Scegli una delle quattro figure e premi **Applica immagine**. Per la sala locale la scelta si riflette anche in **Personalizza** e nelle icone di Windows. Per una sala associata vale sulla panoramica e sul telecomando del coordinatore, anche sui telefoni collegati. **Usa originale** torna a seguire la scelta del PC remoto.

Le sale che richiedono attenzione vengono prima. Premi la scheda per aprire il telecomando. **Solo lettura** permette di seguire lo spettacolo senza impartire comandi. L’ora in basso indica quando è arrivato l’ultimo aggiornamento.

Nel telecomando del coordinatore trovi gli avvisi delle altre sale sotto il nome della sala attiva. Premi l’avviso per raggiungere la sala interessata. Una sala offline è segnalata senza collegamento. **Avvisi sonori** e la campanella del telecomando condividono l’impostazione nella stessa scheda. All’attivazione senti un segnale di prova. Tieni la pagina visibile e lo schermo acceso. Su alcuni telefoni serve un tocco dopo aver cambiato pagina per riattivare l’audio.

**Avvia** deve raggiungere la sala entro 15 secondi. Dopo l’accettazione, la verifica può richiedere fino a 35 secondi. L’avvio viene annullato se cambiano progetto, stato della sala o destinazione durante la verifica.

### Aggiungere una sala

1. Avvia Intervallo sui due PC collegati alla stessa rete privata. Assegna a ogni sala un nome e un’immagine in **Personalizza**. Riserva un indirizzo stabile al PC coordinatore.
2. Sulla regia da invitare apri **Le mie sale** e attiva **Visibile in rete**. La scelta è disattivata al primo avvio. Rimane valida anche cambiando pagina e si sospende finché la sala è associata.
3. Sul coordinatore apri **Le mie sale → Aggiungi sala**. Seleziona la sala e premi **Invita**. L’accesso iniziale è **Solo visualizzazione**. Scegli **Visualizzazione e comandi** se devi usare anche il telecomando.
4. Sul PC invitato premi **Vedi richiesta** oppure apri **Le mie sale**. Confronta le sei cifre mostrate sui due PC e controlla i permessi. Premi **Sì, accetta** solo se tutto coincide, altrimenti premi **Rifiuta**. Hai cinque minuti. L’associazione è completa quando la sala compare sul coordinatore.
5. Se la conferma tarda ad arrivare, lascia le regie accese mentre verificano il collegamento. Se la verifica resta sospesa oltre cinque minuti puoi interromperla. Prima di ripetere l’invito controlla su entrambi i PC se l’associazione risulta già attiva.

La ricerca usa mDNS e DNS-SD su rete IPv4 privata (UDP 5353). La regia usa HTTPS sulla porta TCP indicata in **Aggiungi sala → Gestisci le associazioni → Accesso da telefono**. Alla prima attivazione prova la 18766, poi le porte fino alla 18785 se occupata. Usa una rete fidata e non esporre le porte su Internet.

- **Rete senza multicast** — Su entrambi i PC apri **Le mie sale → Aggiungi sala → Gestisci le associazioni**. Sul coordinatore scegli i permessi e premi **Genera invito**. Trasmetti indirizzo e codice all’altra postazione tramite un canale fidato e inseriscili in **Collega questa sala** entro cinque minuti. Il codice è monouso.
- **Rimozione** — Sul coordinatore apri **Aggiungi sala → Gestisci le associazioni → Autorizzazioni delle sale** e premi **Revoca**. Sulla postazione associata premi **Scollega**.
- **Telefono** — Apri l’indirizzo HTTPS del coordinatore, pagina `/sale`. Verifica sul PC l’impronta SHA-256 del certificato locale autofirmato. Il browser mantiene separata l’associazione HTTPS. L’accesso HTTP sulla porta 18765 resta destinato alla singola sala.
- **Durante lo spettacolo** — I file restano sui PC di proiezione. Se il coordinatore si spegne, usa i telecomandi locali. Al riavvio le sale restano sospese fino al primo stato aggiornato. Mantieni sincronizzati gli orologi dei PC per la scadenza dei comandi.

Il profilo contiene `progetto.json.pre-0.11` per il ripristino prima della migrazione, `sessione.json` e la copia precedente, `comandi.jsonl` per gli esiti e, se configurati, `sale.json` e `sale.json.tls` con credenziali locali. Conserva questi dati sul PC di sala. Per i risultati e i limiti delle prove vedi [Collaudo 0.11](COLLAUDO-0.11.md).

**Le proiezioni** raccoglie i progetti salvati. **Personalizza → Immagine della sala** permette di scegliere fra quattro figure vintage. Salva la scelta per riconoscere la sala accanto a **La mia sala** nel menu laterale, nella scheda del browser e nelle icone della finestra e dell’area di notifica di Windows. La figura è intera e trasparente in tutte le dimensioni. Le postazioni collegate alla stessa sala condividono la scelta. Dopo il primo avvio, apri **Intervallo** dal menu Start di Windows per vedere l’icona scelta anche a regia chiusa. Il file .exe distribuito ha come icona incorporata la Bruna classica.

**Personalizza** gestisce nome sala, immagine, tema, colore e densità. La panoramica mostra collegamento remoto e proiezione selezionata sopra la sequenza a tutta larghezza. La guida rapida è disponibile nell’app anche offline.

In **Film e stacco** puoi scegliere una copertina per ogni proiezione. In archivio **Elimina** rimuove la proiezione dopo conferma. In panoramica puoi riordinare i contenuti dell’intervallo a proiezione ferma. Il QR apre il telecomando e la sala ricorda il dispositivo fino alla revoca. Il browser rinnova il cookie a ogni apertura della regia. Se i dati del sito vengono cancellati o il cookie scade dopo un anno di inattività, occorre inserire nuovamente il PIN. Per revocarla su un solo browser usa **Postazione → Dispositivi associati → Scollega** sul PC di sala. Nome e codice identificano ogni dispositivo.

## Dati e collegamento

- Il profilo della sala si trova in `%APPDATA%\Intervallo`. Contiene il progetto attivo, l’archivio, le preferenze, i file importati e i media della demo.
- La regia mantiene una copia del precedente salvataggio leggibile in `progetto.json.bak`. Al recupero segnala l’operazione nella pagina.
- Le bozze della preparazione si salvano nel browser utilizzato. Un salvataggio da un altro operatore viene rilevato prima della sovrascrittura.
- La porta preferita è 18765. Quando è occupata, la regia si apre sulla porta disponibile scelta per quella sessione. Il PIN si rinnova all’avvio.

## Build e verifiche

La build usa Go 1.25 e Python 3 su Windows x64. Dalla radice del progetto esegui `.\build-windows.ps1`. Il risultato incorpora interfaccia, demo, icona e metadati Windows.

```powershell
go vet ./...
go test ./...
python checks/launcher.py
python checks/regia_window.py
python checks/upgrade.py
python checks/projection.py
python checks/projection.py --recovery-only
python checks/projection.py --protection-only
python checks/projection.py --steps-only
python checks/rooms.py
python checks/discovery.py
python checks/latency.py
node checks/studio-ui.mjs
```

Per verificare le pellicole e lo spostamento in pausa con LibVLC silenziato imposta `$env:INTERVALLO_TEST_CABINA="1"` ed esegui `go test -count=1 -v -run TestCabina .`. Con `$env:STUDIO_TEST_CABINA="1"` e `node checks/studio-ui.mjs` puoi controllare i due temi e la ricerca sul telefono e sul desktop in Firefox. La prova simula le risposte della sala. Aggiungi `$env:STUDIO_TEST_WEBM="1"` per verificare la decodifica di un fotogramma con un film di test creato da FFmpeg. A fine prova azzera le variabili.

Per misurare il passaggio da un cartello manuale al film e provare la sequenza finale con LibVLC in una finestra nascosta, imposta `$env:INTERVALLO_TEST_SLATE="1"`, esegui `go test -count=1 -v -run "TestManualSlateToFilm|TestAfterFilmPlayback" .` e poi azzera la variabile.

Per simulare una verifica occupata oltre i 15 secondi, imposta `$env:INTERVALLO_TEST_SLOW_START="1"`, esegui `go test -count=1 -v -run TestStartBeyondAdmissionWindow .` e poi azzera la variabile. Il test apre una finestra di riproduzione.

Per controllare separatamente il design di sale, libreria e interruttori, il comportamento degli avvisi e la conferma di abbandono, esegui `$env:STUDIO_TEST_DESIGN="1"` prima del comando Node e `$env:STUDIO_TEST_DESIGN=""` per tornare alla suite completa. La prova grafica crea una panoramica con stati simulati. Il test `checks/rooms.py` verifica invece lo scambio di dati tra tre istanze.

Per provare la ricerca su rete privata, esegui `python checks/discovery.py` con tre regie temporanee. Per la prova grafica con quattro regie imposta `$env:STUDIO_TEST_DISCOVERY="1"`, esegui `node checks/studio-ui.mjs` e poi azzera la variabile. Entrambe le prove rendono visibili le sale di test sulla LAN e richiedono il multicast IPv4.

I test di proiezione richiedono VLC 3 x64. Il test nel browser usa Node con WebSocket nativo, Firefox a 64 bit e FFmpeg con il filtro quirc per verificare il QR. I collaudi operano con profili temporanei. Il test del browser salva le schermate nel percorso che stampa all’avvio.

Le pagine HTML sono in `web/views`, gli stili e i moduli JavaScript in `web/static`. I crediti della copertina e la licenza del generatore QR sono inclusi in `web/static/licenze.txt`.
