# Studio Video

Crea video e immagini sul tuo PC, gratis e senza abbonamenti. Si usa dal PC o dall'iPhone, sulla rete di casa.

Serve Windows 10 o 11 a 64 bit, una scheda NVIDIA con almeno 6 GB (per esempio la RTX 3060) con il driver 580 o più recente, e circa 60 GB liberi. Il programma controlla tutto da solo prima di scaricare.

## Come si installa

1. Scarica lo ZIP sul PC (se sei su GitHub: tasto verde **Code**, poi **Download ZIP**). Tasto destro sul file, **Proprietà**, metti la spunta su **Annulla blocco** (se c'è), **OK**.
2. Tasto destro sul file, **Estrai tutto**.
3. Apri la cartella estratta e fai doppio clic su **AVVIA**. Se Windows chiede conferma: **Ulteriori informazioni**, poi **Esegui comunque**.
4. Si apre una finestra nera: lasciala aperta e non cliccarci dentro. Le scritte in inglese sono normali. Dopo un paio di minuti si apre la pagina nel browser. Se Windows chiede il permesso per la rete, scegli **Consenti accesso**.
5. Tocca **Scarica e installa**. Puoi mettere in pausa e riprendere, anche spegnendo il PC.

La prima volta copia tutto in `C:\StudioVideo` e mette l'icona **Studio Video** sul Desktop: da lì in poi si apre con quella. Se vuoi usare un altro disco, metti tu la cartella in un posto come `D:\StudioVideo` e apri AVVIA da lì. In quel caso aggiorna sempre da **Impostazioni**: se apri AVVIA di uno ZIP nuovo dai Download, nasce un'altra copia vuota in `C:\StudioVideo`.

## Dall'iPhone

1. PC e iPhone sulla stessa rete Wi-Fi, con Studio Video aperto sul PC (la finestra nera puoi ridurla a icona).
2. Sul PC apri **Impostazioni**, tocca **Permetti all'iPhone** e rispondi **Sì** a Windows. Basta una volta.
3. Inquadra il codice con la fotocamera.
4. In Safari tocca Condividi, poi **Aggiungi alla schermata Home**.

Per avere un video in Foto: aprilo, tocca **Salva sull'iPhone** e segui i passaggi.

## Come si usa

- **Video**: scrivi in italiano che cosa succede, oppure parti da una tua foto: il video può tenere la forma della foto intera. Scegli camera, effetto e stile.
- **Immagine**: da un'idea a 1, 2 o 4 immagini. Se vuoi una scritta, mettila tra virgolette.
- **Modifica**: cambia una foto con le parole.
- **Storia**: fino a 8 scene montate in un solo video.
- **Galleria**: ogni creazione si può scaricare, rifare, allungare, portare in 4K, unire ad altre o completare con suoni e musica (serve il pacchetto Suoni).

Mentre crea lascia acceso il PC. Se è un portatile tieni aperto il coperchio e attaccata la corrente.

## Che cosa aspettarsi

- I video durano 3 o 5 secondi per volta: si allungano oppure si uniscono.
- La scheda crea a 1280×704 e poi il programma arriva al 4K ridisegnando i particolari. Non è un 4K nato in 4K: con 6 GB non è possibile.
- Ci vogliono minuti, non secondi. Il programma impara i tempi del tuo PC e poi te li dice.
- Non crea persone che parlano e non crea immagini intime.
- I video sono per uso personale: la licenza di un pezzo del motore normale non permette di usarli per lavoro o per pubblicità vere.

Le creazioni restano nella cartella `creazioni`, sul tuo PC. Le tue idee e le tue foto non escono da casa.

## Se qualcosa non va

**Impostazioni**, poi **Controlla e ripara**. Se non basta, **Rapporto per l'assistenza**: è un file con soli dati tecnici.

Per aggiornare: **Impostazioni**, poi **Cerca aggiornamenti**. Creazioni e motori restano.

Per disinstallare copia prima da un'altra parte `C:\StudioVideo\creazioni`, dove ci sono i tuoi video. Poi chiudi la finestra nera ed elimina la cartella `C:\StudioVideo` e l'icona sul Desktop.

## Motori e licenze

| A che cosa serve | Motore | Licenza |
|---|---|---|
| Immagini e testi | Z-Image Turbo, Qwen3 4B | Apache 2.0 |
| Video | Wan 2.2 5B | Apache 2.0 |
| Video in 4 passaggi | Wan2.2 TI2V 5B Turbo | CC BY-NC-SA 4.0, solo uso non commerciale |
| Modifica delle foto | FLUX.2 klein 4B | Apache 2.0 |
| 4K | RelayVSR, Real-ESRGAN | Apache 2.0, BSD 3 |
| Suoni e musica | Stable Audio 3 small | Stability AI Community |
| Motore grande | Wan 2.2 14B, LightX2V, RIFE 4.26 | Apache 2.0, MIT |
| Effetti speciali | LoRA di artificialguybr, SYSTMS e ostris | CC0, Apache 2.0; per alcuni l'autore non indica la licenza: solo uso personale |
| Video con l'audio | LTX-2.3 | LTX-2 Community |

Il motore che li fa girare è [ComfyUI](https://github.com/Comfy-Org/ComfyUI) (GPL-3.0). Il carattere dei titoli è Gabarito (OFL).

## Per chi programma

`app/server.py` avvia tutto; `lavori.py` è la coda, `flussi.py` le ricette per ComfyUI, `catalogo.py` i file da scaricare.
Prove: `python prove/test_*.py` e `python prove/prova_completa.py CARTELLA_COMFYUI` (usa immagini finte, senza scheda video).
