# Intervallo 0.11 per Windows x64

## Correzioni operative 0.11.2

Con la build Windows sono passate le prove di riproduzione, la migrazione e la suite Firefox su 40 combinazioni di pagina e larghezza. Dopo un arresto simulato a 01:12:34, la regia ha proposto 01:12:30. Verificati anche la ripresa del timer esteso, F8, F9, F10, il cambio di traccia, i sottotitoli e il ritorno dal cartello di cortesia. Durante la preparazione parallela di un altro spettacolo il film è avanzato di 3,75 s in 3,80 s con 15 richieste di anteprima.

Sono passati `go vet ./...` e `go test -count=1 ./...`. Da una copia pulita dei sorgenti del commit `c128683` è stato possibile ricompilare l’eseguibile e ripetere `go vet` e i cinque test Go mirati, senza usare i documenti originali della specifica o file esterni alla versione registrata del progetto.

| Scenario | Risultato osservato | Come ripetere |
|---|---|---|
| Seconda parte dopo arresto del processo | Con LibVLC il film è tornato in pausa nella seconda parte anche dopo aver rimosso le copie del prefilm e del cartello d’intervallo. Il recupero ha usato il progetto interrotto e conservato la nuova selezione per il successivo avvio. | `python checks/projection.py --recovery-only` |
| Cartello ancora necessario | La sala ha rifiutato il recupero con il cartello mancante. Dopo l’abbandono esplicito, un secondo arresto e riavvio ha confermato la chiusura del punto e l’avvio dell’altro spettacolo. In Firefox l’annullamento non invia comandi. | Stessa prova, test Go di persistenza e test grafico |
| Copertina eliminata dopo il salvataggio | Verifica e avvio riusciti. La richiesta dell’immagine ha restituito la copertina predefinita. Il medesimo file mancante inserito in scaletta viene segnalato. | Stessa prova e `TestCoverNeverBlocksPreflight` |
| Soglia dell’ultimo minuto | In Firefox, simulando 61, 60 e 59 secondi nella stessa fase, è stato richiesto un solo segnale oltre a quello di attivazione, sia nella griglia sia nel telecomando. Il test intercetta Web Audio e non misura il suono fisico. | `STUDIO_TEST_DESIGN=1` e test del browser |
| Telecomando | A 320 e 390 px i comandi e l’avviso restano entro lo schermo. L’avviso apre la destinazione corretta, esclude la sala già visualizzata, distingue la sola lettura e perde il collegamento se la sala è offline. | Stesso test, stati simulati |
| Coordinatore | Tre processi con identità distinte sullo stesso PC, collegati via TLS. Verificati chiusura di un recupero remoto, nuovo avvio, permessi, duplicati e continuità al riavvio del coordinatore. | `python checks/rooms.py` |
| Avvio lento | Occupando il controllo per 15,5 s, la demo è partita dopo circa 18,4 s. In un test separato, cambiando la selezione durante la verifica l’avvio è stato rifiutato. Il tempo di attesa del coordinatore è coperto anche da un test con consegna simulata. | `INTERVALLO_TEST_SLOW_START=1` e test Go |

Le prove usano profili temporanei. Mancano ancora il proiettore, l’impianto audio, i telefoni fisici e il comportamento sulla rete della sala con più PC. La [scheda per la prova in sala](PROVA-IN-SALA.md) prevede un’ora a sala vuota.

## Aggiornamento grafico 0.11.1

Su Windows con Firefox ho verificato la scheda singola, il selettore di immagini e la griglia multisala a 320, 390, 768, 1024 e 1440 px. La griglia di esempio usa quattro stati simulati, inclusa una sala offline. Il test controlla la persistenza della scelta locale e il mantenimento del focus durante l’aggiornamento. Per gli avvisi, la ripresa dallo stesso punto, il limite di attesa, la ripetizione del countdown e il cartello di cortesia verifica sia il valore del controllo sia la posizione del cursore acceso e spento.

Con tre processi reali sullo stesso PC ho verificato la scelta dell’icona di una sala associata, il riavvio del coordinatore, il ripristino dell’immagine di origine e la conservazione delle preferenze della sala remota. L’interfaccia su telefono è simulata in Firefox. Resta da controllare il comportamento su un telefono fisico, in particolare la riproduzione degli avvisi audio.

## Condizioni di prova della 0.11.0

Un PC Windows build 26100, Go 1.25.1, LibVLC 3.0.23 a 64 bit, WebView2 e Firefox 162.0.2. I test avviano profili temporanei distinti. I video sono la demo inclusa o campioni locali generati con FFmpeg. Il telefono è simulato con le dimensioni della pagina in Firefox. La prova multisala usa tre processi e tre identità sullo stesso PC.

La build è destinata al collaudo operativo. Il superamento dei test automatici non sostituisce la verifica sul proiettore, sul dispositivo audio e sulla rete del cinema.

Sono passati `go vet ./...`, `go test -count=1 ./...` e le prove di migrazione del profilo precedente, avvio, riapertura di WebView2 e annullamento della scelta nativa di file e cartelle. Il test Firefox comprende 40 combinazioni di pagina e larghezza. La migrazione è stata verificata su un profilo temporaneo con bozze, selezione, file collegati, associazioni e punti di stacco.

## Risultati per intervento

| Rif. | Versione | Esito e ambiente | Verifiche ancora necessarie |
|---|---|---|---|
| 01 | 0.11.0 | Go e processi Windows. Processo terminato a 01:12:34, ripresa proposta a 01:12:30 in seconda parte. Scarto di 4 secondi. Verificati anche pausa, muto, attesa manuale, residuo dopo estensione, copia precedente e chiusura a fine film. | Arresto elettrico e disco della sala pieno. |
| 02 | 0.11.0 | Windows e LibVLC. Rimossa una clip dopo la verifica. Finestra rimasta aperta, stato nero, comando di cortesia e ritorno al film. Provati anche F8, F9 e F10 con messaggi nativi alla finestra e chiusura della finestra. | Verificare nero, leggibilità del messaggio e silenzio effettivi dall’ultima fila. |
| 03 | 0.11.0 | Go e LibVLC. Falso JPG e MP4 illeggibile respinti. Schermo assente simulato con identificativo inesistente. Verifica delle immagini e dei punti del film. | Copia su disco con spazio insufficiente, NAS e unità mappata con disconnessione reale. |
| 04 | 0.11.0 | Firefox, WebView2 e LibVLC. QR decodificato, PIN, pausa, salti, conferma oltre lo stacco, anticipo annullato, stop e blocco dei comandi con eventi offline e online simulati. | Telefono fisico su Wi-Fi, riconnessione dopo blocco e cambio effettivo di indirizzo IP. |
| 05 | 0.11.0 | MKV sintetico con due tracce silenziose e sottotitoli. Confermati gli identificativi della seconda traccia audio e dei sottotitoli riletti da LibVLC dopo il passaggio a una clip. Muto conservato. | Ascolto in sala, sincronismo e disconnessione fisica dell’uscita audio. |
| 06 | 0.11.0 | Prova completa Windows con countdown e ripresa manuale abbreviata. Conclusione autonoma e revisione invariata. Test Go della copia delle durate. | Controllare le transizioni sul secondo schermo. |
| 07 | 0.11.0 | Firefox e LibVLC. Selezione di zero con il player, ripresa prima dello stacco, prosecuzione in seconda parte e compatibilità dei campi precedenti. | Verificare la precisione con i codec della rassegna. |
| 08 | 0.11.0 | Windows. Film fino alla fine senza pausa, pausa su comando e programmata, countdown singolo con cartello di attesa, ripresa manuale e automatica. | Validare i tempi reali dell’evento e le preferenze di ripetizione. |
| 09 | 0.11.0 | LibVLC e due client HTTP sullo stesso PC. Durante la verifica e il salvataggio di B e 14 richieste di anteprima, A è avanzata di 3,50 s in 3,58 s ed è rimasta selezionata dopo lo stop. Risposta massima di 32 ms su 22 letture dello stato. Verificati anche conflitti, bozze e duplicazione. | Ripetere da un secondo computer fisico con video ad alto bitrate. La misura riguarda la posizione del lettore, non i fotogrammi effettivamente mostrati. |
| 10 | 0.11.0 | Go e Firefox. Creazione e recupero di un modello, filtro e inserimento dalla libreria, copia indipendente delle durate e blocco della rimozione di una risorsa usata dalla sessione. | Provare la sostituzione di file su storage condiviso con più operatori. |
| 11 | 0.11.0 | Tre processi Windows su loopback, invito TLS, visualizzazione e comando, doppio «Avanti» eseguito una volta nella seconda sala. Riavvio del coordinatore, scorrimento del timer locale, sala offline e revoca. | Tre PC fisici, cambio IP, certificato sul telefono e prova con distacco della rete. Nessuna notifica a schermo bloccato. |

## Che cosa vede il pubblico

| Situazione | In sala | In regia |
|---|---|---|
| File, traccia o uscita non disponibile alla verifica | Nessuna nuova proiezione viene avviata. | Correggere il contenuto o l’uscita e ripetere la verifica. Si può salvare una bozza. |
| Errore gestito a finestra integra | Nero o cartello locale. Il lettore riceve il comando di muto. | Verificare il problema e confermare il punto con **Torna al film**, oppure terminare. |
| Arresto del processo o chiusura della finestra di proiezione | Il desktop può diventare visibile. Non esiste un processo esterno di protezione. | Proteggere l’uscita dal proiettore, riaprire Intervallo se necessario e controllare il recupero. |
| Telefono o coordinatore scollegato | Il film e i timer locali proseguono. L’attesa senza limite rimane in attesa. | Usare la postazione locale. Alla riconnessione rileggere lo stato prima di agire. |
| Scrittura del recupero fallita | La proiezione continua. | Controllare l’avviso e lo spazio disco. Il punto disponibile può essere precedente a quello atteso. |

## Riproducibilità

Usare i comandi del [README](README.md) con la build presente nella radice del progetto. Per indicare un eseguibile di prova diverso impostare `INTERVALLO_TEST_BINARY`. Per la prova browser completa su Firefox impostare `STUDIO_TEST_WEBM=1`. Per ripetere lo stesso percorso attraverso le cartelle autorizzate impostare anche `STUDIO_TEST_STORAGE=1`. La prova di cancellazione delle finestre native si abilita con `INTERVALLO_NATIVE_PICKER=1`. Eseguire i test che usano il desktop uno alla volta e a sala libera.

Per ripetere la sola misura dell’editor concorrente eseguire `python checks/projection.py --editor-only`. Per controllare la segnalazione di una regia precedente ancora aperta, eseguire `python checks/regia_window.py --previous` seguito dal percorso dell’eseguibile 0.10.0.
