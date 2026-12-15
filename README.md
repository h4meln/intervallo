# Intervallo

Regia di proiezione per Windows x64. Il computer di sala riproduce il film con LibVLC e ospita le pagine usate dagli operatori sulla rete locale.

## Prima prova

1. Sul PC collegato al proiettore installa VLC 3 a 64 bit e avvia **Intervallo.exe**.
2. In **Guida rapida** scegli **Apri la demo**, poi **Prova lo stacco**. Il breve film e i due cartelli sono inclusi.
3. Al cartello finale premi **Riprendi film**. La prova sullo schermo principale si apre in finestra. Per la proiezione a pieno schermo scegli **Avvia**.
4. Per usare il telefono, inquadra il QR di **Collegamento remoto** nella panoramica del PC di sala e inserisci il PIN al primo accesso. Su un secondo PC puoi aprire l’indirizzo indicato in **Postazione**. Se Windows chiede l’accesso alla rete, consenti la rete privata della sala.

Sul PC di proiezione si apre una finestra di Intervallo con un proprio profilo WebView2. Se la finestra non riesce a caricare la regia, puoi riprovare o aprire l’indirizzo nel browser. Il server resta nell’area di notifica di Windows anche dopo la chiusura della finestra o del pannello dettagli. Un secondo avvio riapre la stessa regia. A proiezione ferma scegli **Postazione → Spegni** sul PC host. Puoi anche fare clic destro sull’icona accanto all’orologio e scegliere **Esci da Intervallo…**.

## Preparare uno spettacolo

In **Le proiezioni**, un archivio vuoto apre il primo passaggio. Con **Salva bozza** crei una scheda condivisa anche prima di scegliere il film. Qualunque operatore associato può riprendere la preparazione dal passaggio salvato. Il controllo finale rende la proiezione disponibile al telecomando.

Nel repertorio trovi i cartelli pronti, tre modelli modificabili, una clip della sala e un conto alla rovescia da 1 a 60 secondi. Il conto alla rovescia è già incluso e il PC di sala prepara il taglio scelto anche offline. Come gli altri video segue la durata e la modalità di ripresa impostate nella scaletta.

Sul PC di proiezione **Collega da questo PC** apre la finestra di Windows e conserva un riferimento al file originale. Dal secondo PC puoi caricare un file locale o sceglierlo dalle cartelle autorizzate del server. Per un film di grandi dimensioni già presente sull’host o su un NAS, il collegamento alla cartella evita la copia. In **Trova la scena nel film**, passa sulla barra per vedere il fotogramma, fai clic per selezionarlo oppure premi **Metà esatta**. Con **Zoom 10 s** puoi affinare il punto a passi di un decimo di secondo. Fai clic sul tempo per inserire una posizione precisa o su **Prova gli ultimi 3 s** per ascoltare e vedere il passaggio. Conferma con **Usa questo punto**. I fotogrammi sono disponibili per i formati leggibili dal browser. Puoi sempre inserire il tempo con i campi ore, minuti e secondi.

In **Prima del film** puoi aggiungere cartelli di benvenuto o clip. La prima parte inizia automaticamente dopo l’ultimo contenuto. **Prova lo stacco** comincia cinque secondi prima dell’intervallo. Puoi disegnare una variante con titolo e colori o scegliere immagini tue. Usa **Aggiungi contenuto** per inserire cartelli e video. Puoi sostituire ciascun elemento con il + sull’anteprima, rimuoverlo o spostarlo dalla maniglia con mouse, tocco o frecce della tastiera. La selezione del video compila la durata. Per l’ultimo contenuto della pausa scegli la ripresa automatica per impostare minuti e secondi, oppure quella manuale per mantenerlo in sala fino al comando **Riprendi film**. La verifica finale controlla file, leggibilità del film, posizione dello stacco e uscita video.

In **Telecomando → Controlli avanzati** puoi mettere in pausa il film, continuare o saltare di dieci secondi. Lo schermo di proiezione viene portato davanti all’avvio. I salti nella prima parte si fermano al limite dello stacco. Per interrompere la proiezione, apri la stessa sezione e conferma **Termina proiezione**.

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
node checks/studio-ui.mjs
```

I test di proiezione richiedono VLC 3 x64. Il test nel browser usa Node con WebSocket nativo, Firefox a 64 bit e FFmpeg con il filtro quirc per verificare il QR. I collaudi operano con profili temporanei. Il test del browser salva le schermate nel percorso che stampa all’avvio.

Le pagine HTML sono in `web/views`, gli stili e i moduli JavaScript in `web/static`. I crediti della copertina e la licenza del generatore QR sono inclusi in `web/static/licenze.txt`.
