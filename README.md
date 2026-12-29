# Studio Video

Crea video e immagini sul tuo PC, gratis e senza abbonamenti. Si usa dal PC o dall'iPhone, sulla rete di casa.

Serve Windows 10 o 11 a 64 bit, una scheda NVIDIA con almeno 6 GB (per esempio la RTX 3060) e circa 60 GB liberi.

## Come si installa

1. Scarica lo ZIP sul PC. Tasto destro sul file, **Proprietà**, metti la spunta su **Annulla blocco** (se c'è), **OK**.
2. Tasto destro sul file, **Estrai tutto**.
3. Apri la cartella estratta e fai doppio clic su **AVVIA**. Se Windows chiede conferma: **Ulteriori informazioni**, poi **Esegui comunque**.
4. Si apre una finestra nera: lasciala aperta. Dopo un paio di minuti si apre la pagina nel browser.
5. Tocca **Scarica e installa**. Puoi mettere in pausa e riprendere, anche spegnendo il PC.

La prima volta copia tutto in `C:\StudioVideo` e mette l'icona **Studio Video** sul Desktop: da lì in poi si apre con quella.

## Come si usa

- **Video**: scrivi in italiano che cosa succede, oppure parti da una tua foto. Scegli camera, effetto e stile.
- **Immagine**: da un'idea a 1, 2 o 4 immagini.
- **Modifica**: cambia una foto con le parole.
- **Storia**: fino a 8 scene montate in un solo video.
- **Galleria**: ogni creazione si può scaricare, rifare, allungare, portare in 4K, unire ad altre o completare con suoni e musica.

Per usarlo dall'iPhone apri **Impostazioni** sul PC e inquadra il codice.

## Che cosa aspettarsi

- I video durano 3 o 5 secondi per volta: si allungano oppure si uniscono.
- La scheda crea a 832×480 e poi il programma ingrandisce fino al 4K. Non è un 4K nato in 4K: con 6 GB non è possibile.
- Ci vogliono minuti, non secondi. Il programma impara i tempi del tuo PC e poi te li dice.
- Non crea persone che parlano e non crea immagini intime.

Le creazioni restano nella cartella `creazioni`, sul tuo PC. Le tue idee e le tue foto non escono da casa.

## Se qualcosa non va

**Impostazioni**, poi **Controlla e ripara**. Se non basta, **Rapporto per l'assistenza**: è un file con soli dati tecnici.
Per disinstallare elimina la cartella `C:\StudioVideo` e l'icona sul Desktop.

## Motori e licenze

| A che cosa serve | Motore | Licenza |
|---|---|---|
| Immagini e testi | Z-Image Turbo, Qwen3 4B | Apache 2.0 |
| Video | Wan 2.1 Fun 1.3B, rCM, RIFE 4.26 | Apache 2.0, MIT |
| Modifica delle foto | FLUX.2 klein 4B | Apache 2.0 |
| 4K | RelayVSR, Real-ESRGAN | Apache 2.0, BSD 3 |
| Suoni e musica | Stable Audio 3 small | Stability AI Community |
| Massima qualità | Wan 2.2 14B, LightX2V | Apache 2.0 |
| Video con l'audio | LTX-2.3 | LTX-2 Community |

Il motore che li fa girare è [ComfyUI](https://github.com/Comfy-Org/ComfyUI) (GPL-3.0). Il carattere dei titoli è Gabarito (OFL).

## Per chi programma

`app/server.py` avvia tutto; `lavori.py` è la coda, `flussi.py` le ricette per ComfyUI, `catalogo.py` i file da scaricare.
Prove: `python prove/test_*.py` e `python prove/prova_completa.py CARTELLA_COMFYUI` (usa immagini finte, senza scheda video).
