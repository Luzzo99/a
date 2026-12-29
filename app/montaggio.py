"""Tutto quello che si fa con ffmpeg: leggere, tagliare, unire, portare in 4K, aggiungere l'audio."""
import array
import asyncio
import math
import os
import re
import shutil
import subprocess
import uuid

import imageio_ffmpeg
from PIL import Image

import sistema
from comune import ESRGAN, INGRANDITORE, LAVORO, Annullato, Problema, registra

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
# Le etichette dei colori fanno vedere lo stesso video uguale su iPhone, PC e televisore.
_COLORI = ["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
           "-color_range", "tv"]
_ETICHETTE = "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv"
_A_709 = f"scale=out_color_matrix=bt709:out_range=tv,{_ETICHETTE}"
# I video dell'iPhone spesso sono HDR: senza questo passaggio diventerebbero grigi e slavati.
# agamma=0: la luce si converte tutta insieme e non colore per colore, altrimenti la pelle diventa arancione.
_DA_HDR = ("zscale=t=linear:npl=203:agamma=0,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:param=0.6:desat=0,"
           "zscale=t=bt709:m=bt709:r=tv,format=yuv420p")
_AUDIO = ["-c:a", "aac", "-b:a", "192k"]
_SENZA_PERDITE = ["-c:v", "libx264", "-preset", "veryfast", "-qp", "0", *_COLORI]
PEZZO = 31       # fotogrammi per volta nel 4K: di piu' non entra in 6 GB
SOVRAPPOSTI = 4  # fotogrammi in comune tra un pezzo e l'altro, sfumati per non vedere la giunta
BLOCCO = 60      # fotogrammi per volta nel 4K semplice: tutti insieme riempirebbero il disco


def _x264(crf, preset="medium"):
    return ["-c:v", "libx264", "-preset", preset, "-crf", str(crf), *_COLORI, "-movflags", "+faststart"]


# Un tratto in 4K ancora da unire all'originale: quasi senza perdite. Senza fotogrammi «all'indietro» (bf 0) i tratti si
# attaccano uno dietro l'altro con i tempi esatti.
_TRATTO = [*_x264(8, "veryfast"), "-bf", "0"]


def cartella_lavoro():
    c = LAVORO / uuid.uuid4().hex[:8]
    c.mkdir(parents=True)
    return c


def pulisci_lavoro():
    shutil.rmtree(LAVORO, ignore_errors=True)


async def comando(args, annullato=lambda: False, controlla=None, limite=None):
    """Lancia un programma esterno e aspetta; si ferma se l'utente annulla o se passa il tempo limite."""
    LAVORO.mkdir(parents=True, exist_ok=True)
    diario = LAVORO / f"comando-{uuid.uuid4().hex[:8]}.log"
    if args[0] == FFMPEG:  # niente scheda del file di partenza: un video dell'iPhone ci tiene scritto anche il luogo
        args = [FFMPEG, "-hide_banner", "-v", "warning", *args[1:]]
    inizio = asyncio.get_running_loop().time()
    with open(diario, "wb") as log:
        proc = subprocess.Popen([str(a) for a in args], stdout=log, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, creationflags=sistema.SENZA_FINESTRA)
        sistema.lega_al_programma(proc)
        try:
            while proc.poll() is None:
                if annullato():
                    raise Annullato
                if controlla:
                    controlla()
                if limite and asyncio.get_running_loop().time() - inizio > limite:
                    raise Problema("Un passaggio ci ha messo troppo tempo e l'ho fermato.")
                await asyncio.sleep(0.2)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    testo = diario.read_text(encoding="utf8", errors="replace")
    diario.unlink(missing_ok=True)
    if proc.returncode:
        registra(f"comando non riuscito ({proc.returncode}): {' '.join(map(str, args))[:1500]}\n{testo[-2500:]}")
        if re.search(r"No space left|ENOSPC|not enough space", testo, re.I):
            raise Problema("Il disco è pieno. Libera spazio e riprova.")
        raise Problema("Un passaggio del montaggio non è riuscito. Controlla lo spazio libero e riprova.")
    return testo


def leggi(percorso):
    """Misure, durata e audio di un video, girato come si vede davvero."""
    r = subprocess.run([FFMPEG, "-hide_banner", "-i", str(percorso), "-map", "0:v:0", "-c", "copy", "-f", "null", "-"],
                       capture_output=True, text=True, encoding="utf8", errors="replace", timeout=120,
                       stdin=subprocess.DEVNULL, creationflags=sistema.SENZA_FINESTRA)
    entrata = r.stderr.split("Output #0")[0]
    v = re.search(r"Stream #0.*?Video:.*?(\d{2,5})x(\d{2,5})", entrata)
    n = re.findall(r"frame=\s*(\d+)", r.stderr)
    fps = re.search(r"([\d.]+) fps", entrata)
    if r.returncode or not (v and n and fps) or not int(n[-1]):
        raise Problema("Questo video non si apre. Prova con un altro file MP4 o MOV.")
    w, h, n, fps = int(v[1]), int(v[2]), int(n[-1]), float(fps[1])
    giro = re.search(r"rotation of (-?[\d.]+)", entrata)
    if giro and round(abs(float(giro[1]))) % 180 == 90:
        w, h = h, w
    return {"w": w, "h": h, "fps": fps, "fotogrammi": n, "secondi": round(n / fps, 2), "audio": "Audio:" in entrata,
            "hdr": bool(re.search(r"arib-std-b67|smpte2084", entrata)),
            "etichette": bool(re.search(r"Video:.*(bt709|bt470|smpte170m|smpte240m|bt2020|fcc|gbr)", entrata))}


def velocita(dati):
    """I fotogrammi al secondo del risultato: se i pezzi vanno tutti a 24 (o a 25, o al doppio) si resta li', altrimenti 30."""
    return next((v for v in (24, 25) if all(min(abs(d["fps"] - v), abs(d["fps"] - 2 * v)) < 0.4 for d in dati)), 30)


def formato_di(w, h):
    return "orizzontale" if w > h * 1.15 else "verticale" if h > w * 1.15 else "quadrato"


def _riempi(w, h):
    """Porta alla misura esatta tagliando i bordi in piu', mai deformando."""
    return f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1"


async def importa(origine, dest, secondi, annullato=lambda: False):
    """Un video caricato diventa un MP4 che si apre dappertutto, al massimo in 4K."""
    d = await asyncio.to_thread(leggi, origine)
    k = min(1, 3840 / max(d["w"], d["h"]))
    fps = min((24, 25, 30, 50, 60), key=lambda v: abs(v - d["fps"]))
    # I video HD senza etichette sono fatti con i colori dell'HD: lasciati indovinare a ffmpeg si sposterebbero.
    prima = _ETICHETTE + "," if not d["etichette"] and min(d["w"], d["h"]) >= 720 else ""
    colori = _DA_HDR if d["hdr"] else _A_709
    # start_time=0 e first_pts=0: immagini e audio partono insieme, anche se nel file uno comincia dopo.
    await comando([FFMPEG, "-y", "-i", origine, "-map", "0:v:0", "-map", "0:a:0?", "-t", secondi, "-vf",
                   f"{prima}fps={fps}:start_time=0,scale={round(d['w'] * k / 2) * 2}:{round(d['h'] * k / 2) * 2}:"
                   f"flags=lanczos,setsar=1,{colori}",
                   *(["-af", "aresample=48000:async=1:first_pts=0"] if d["audio"] else []),
                   *_x264(15, "fast"), *_AUDIO, dest], annullato)
    return d


async def copertina(video, dest, annullato=lambda: False):
    """L'immagine ferma che si vede nella galleria."""
    await comando([FFMPEG, "-y", "-i", video, "-vf", "scale=720:720:force_original_aspect_ratio=decrease:flags=lanczos",
                   "-frames:v", "1", "-q:v", "3", "-update", "1", dest], annullato)


async def ultimo_fotogramma(video, dest, annullato=lambda: False):
    # Si conta dall'inizio: dalla fine non andrebbe bene quando l'audio dura piu' delle immagini.
    da = max(0, (await asyncio.to_thread(leggi, video))["secondi"] - 0.6)
    await comando([FFMPEG, "-y", "-ss", f"{da:.3f}", "-i", video, "-map", "0:v:0", "-update", "1", dest], annullato)


async def coda(video, dest, misura, fps, quanti, annullato=lambda: False):
    """Gli ultimi fotogrammi di un video: da li' il motore capisce come si stava muovendo e continua."""
    d = await asyncio.to_thread(leggi, video)
    da = max(0, (d["fotogrammi"] / d["fps"]) - quanti / fps - 1)
    dest.parent.mkdir(parents=True, exist_ok=True)
    # Si conta all'indietro: cosi' l'ultimo e' davvero l'ultimo anche quando la velocita' cambia.
    await comando([FFMPEG, "-y", "-ss", f"{da:.3f}", "-i", video, "-map", "0:v:0", "-vf",
                   f"scale={misura[0]}:{misura[1]}:flags=lanczos,setsar=1,reverse,setpts=PTS-STARTPTS,fps={fps},"
                   f"tpad=stop_mode=clone:stop={quanti},trim=end_frame={quanti},reverse,setpts=N/{fps}/TB,{_A_709}",
                   "-r", fps, *_SENZA_PERDITE, dest], annullato)


async def raddrizza(video, dest, forma, annullato=lambda: False):
    """Il motore lavora a multipli di 32: il pezzo nuovo torna alle proporzioni esatte del video a cui si attacca."""
    d = await asyncio.to_thread(leggi, video)
    alto = round(d["w"] * forma[1] / forma[0] / 2) * 2
    if alto == d["h"]:
        return video
    await comando([FFMPEG, "-y", "-i", video, "-map", "0:v:0", "-map", "0:a:0?", "-vf",
                   f"scale={d['w']}:{alto}:flags=lanczos,setsar=1,{_A_709}", *_SENZA_PERDITE, "-c:a", "copy", dest], annullato)
    return dest


# Nei filtri il tempo si conta in fotogrammi interi (settb=1/fps): con i microsecondi un fotogramma usciva doppio.
async def unisci(pezzi, dest, misura, fps, annullato=lambda: False, dissolvenza=0.0):
    """Attacca piu' video. dissolvenza: secondi in cui uno sfuma nell'altro (0 = taglio netto)."""
    w, h = misura
    dati = [await asyncio.to_thread(leggi, p) for p in pezzi]
    con_audio = any(d["audio"] for d in dati)
    ingressi, filtri = [], []
    for i, (p, d) in enumerate(zip(pezzi, dati)):
        ingressi += ["-i", p]
        # Una forma quasi uguale si adatta senza tagliare: altrimenti nella giunta l'immagine farebbe un piccolo salto.
        adatta = (f"scale={w}:{h}:flags=lanczos,setsar=1" if abs(d["w"] / d["h"] * h / w - 1) < 0.03 else _riempi(w, h))
        filtri.append(f"[{i}:v:0]{adatta},fps={fps},setpts=PTS-STARTPTS,format=yuv420p,settb=1/{fps}[v{i}]")
        if con_audio:
            durata = d["fotogrammi"] / d["fps"]
            sorgente = f"[{i}:a:0]asetpts=PTS-STARTPTS," if d["audio"] else "anullsrc=r=48000:cl=stereo,"
            filtri.append(f"{sorgente}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                          f"apad,atrim=0:{durata:.5f}[a{i}]")
    n = len(pezzi)
    if dissolvenza and n > 1:
        passo, fine = "[v0]", dati[0]["fotogrammi"] / dati[0]["fps"]
        for i in range(1, n):
            inizio = fine - dissolvenza
            filtri.append(f"{passo}[v{i}]xfade=transition=fade:duration={dissolvenza:.5f}:offset={inizio:.5f}[x{i}]")
            passo, fine = f"[x{i}]", inizio + dati[i]["fotogrammi"] / dati[i]["fps"]
        filtri.append(f"{passo}null[v]")
        if con_audio:
            passo = "[a0]"
            for i in range(1, n):
                filtri.append(f"{passo}[a{i}]acrossfade=d={dissolvenza:.5f}[y{i}]")
                passo = f"[y{i}]"
            filtri.append(f"{passo}anull[a]")
    else:
        filtri.append("".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1[v]")
        if con_audio:
            filtri.append("".join(f"[a{i}]" for i in range(n)) + f"concat=n={n}:v=0:a=1[a]")
    filtri.append(f"[v]{_A_709}[vf]")
    await comando([FFMPEG, "-y", *ingressi, "-filter_complex", ";".join(filtri), "-map", "[vf]",
                   *(["-map", "[a]", *_AUDIO] if con_audio else []), *_x264(14), dest], annullato)


def _ascolta(audio, secondi):
    """(da che secondo prendere il suono, di quanti decibel alzarlo).

    Quello che esce dal modello comincia spesso con un po' di silenzio, e certi suoni leggeri dal telefono non si
    sentirebbero: si parte da dove c'e' davvero qualcosa e si porta tutto allo stesso volume dei video che si trovano in rete.
    """
    prova = lambda *a: subprocess.run([FFMPEG, "-hide_banner", "-nostats", *a], capture_output=True, timeout=120,
                                      stdin=subprocess.DEVNULL, creationflags=sistema.SENZA_FINESTRA)
    onda = array.array("h", prova("-i", str(audio), "-ac", "1", "-ar", "8000", "-f", "s16le", "-").stdout)
    forza = [sum(v * v for v in onda[i:i + 400]) for i in range(0, len(onda), 400)]  # 20 misure al secondo
    primo = next((i for i, v in enumerate(forza) if v > max(forza) / 3000), 0)  # 35 decibel sotto il punto piu' forte
    da = max(0, min((primo - 1) / 20, len(onda) / 8000 - secondi))
    r = prova("-ss", f"{da:.3f}", "-t", f"{secondi:.3f}", "-i", str(audio), "-af", "loudnorm=print_format=json", "-f", "null", "-")
    m = dict(re.findall(r'"input_(i|tp)" : "(-?[\d.]+)"', r.stderr.decode("utf8", "replace")))
    # Le punte possono passare il massimo di qualche decibel: le abbassa «alimiter».
    return da, min(-16 - float(m["i"]), 6 - float(m["tp"]), 36) if len(m) == 2 else 0


async def metti_audio(video, audio, dest, annullato=lambda: False):
    """Sostituisce l'audio: il video non viene toccato, quindi non perde qualita'."""
    d = await asyncio.to_thread(leggi, video)
    fine = d["fotogrammi"] / d["fps"]
    da, alza = await asyncio.to_thread(_ascolta, audio, fine)
    filtro = (f"[1:a]atrim={da:.3f}:{da + fine:.3f},asetpts=PTS-STARTPTS,volume={alza:.1f}dB,alimiter=limit=0.8:level=0,"
              f"aresample=48000,apad,atrim=0:{fine:.3f},afade=t=in:d=0.08,afade=t=out:st={max(0, fine - 0.6):.3f}:d=0.6[a]")
    await comando([FFMPEG, "-y", "-i", video, "-i", audio, "-filter_complex", filtro, "-map", "0:v:0", "-map", "[a]",
                   "-c:v", "copy", *_AUDIO, "-movflags", "+faststart", dest], annullato)


# ---------------------------------------------------------------- 4K

def misure_4k(w, h):
    """(misura da dare al motore, misura finale). La forma resta quella dell'originale, la fatica e' sempre la stessa."""
    for grande in ((3840, 2160), (2160, 3840)):
        if abs(w / h * grande[1] / grande[0] - 1) < 0.03:
            break
    else:
        k = min((3840 * 2160 / (w * h)) ** 0.5, 3840 / max(w, h))
        grande = (round(w * k / 16) * 16, round(h * k / 16) * 16)
    return (grande[0] // 4, grande[1] // 4), grande


def in_4k(w, h):
    return max(w, h) >= 3840 or w * h >= 8_000_000


def tagli(fotogrammi):
    """Dove inizia ogni pezzo: tutti lunghi PEZZO, con almeno SOVRAPPOSTI fotogrammi in comune."""
    if fotogrammi <= PEZZO:
        return [0]
    k = max(2, math.ceil((fotogrammi - SOVRAPPOSTI) / (PEZZO - SOVRAPPOSTI)))
    return [round(i * (fotogrammi - PEZZO) / (k - 1)) for i in range(k)]


async def taglia_per_4k(video, fps, cartella, annullato=lambda: False):
    """Prepara i pezzi piccoli da ridisegnare. Restituisce [(file, primo fotogramma)] e il totale."""
    d = await asyncio.to_thread(leggi, video)
    w, h = misure_4k(d["w"], d["h"])[0]
    intero = cartella / "intero.mp4"
    await comando([FFMPEG, "-y", "-i", video, "-map", "0:v:0", "-vf",
                   f"fps={fps},{_riempi(w, h)},tpad=stop_mode=clone:stop={PEZZO},{_A_709}", *_SENZA_PERDITE, intero],
                  annullato)
    totale = (await asyncio.to_thread(leggi, intero))["fotogrammi"] - PEZZO
    pezzi = []
    for i, inizio in enumerate(tagli(totale)):
        p = cartella / f"pezzo{i:03d}.mp4"
        await comando([FFMPEG, "-y", "-i", intero, "-vf",
                       f"trim=start_frame={inizio}:end_frame={inizio + PEZZO},setpts=PTS-STARTPTS", *_SENZA_PERDITE, p],
                      annullato)
        pezzi.append((p, inizio))
    intero.unlink()
    return pezzi, totale


def _utile(w, h):
    """La parte dell'originale che finisce nel risultato, e quante volte e' piu' grande di quella che legge il motore."""
    (piccola, _), (gw, gh) = misure_4k(w, h)
    k = max(gw / w, gh / h)
    a, b = round(gw / k / 2) * 2, round(gh / k / 2) * 2
    return a, b, a / piccola


def _con_originale(w, h, pixel, tempi=""):
    """Filtri: uniscono il 4K del motore, che e' il primo ingresso, all'originale, che e' il secondo."""
    (gw, gh), (a, b, volte) = misure_4k(w, h)[1], _utile(w, h)
    if volte > 1.6:
        # Le riprese vere da 1080p in su hanno molto piu' di quello che il motore legge: resta tutto, e dal motore si
        # prende solo il dettaglio finissimo che manca.
        return (f"[1:v:0]{tempi}{_riempi(gw, gh)},format={pixel}[vero];"
                f"[0:v:0]{tempi}{_riempi(gw, gh)},format={pixel},split[m1][m2];"
                f"[m2]scale={a}:{b}:flags=bicubic,scale={gw}:{gh}:flags=lanczos[basso];"
                "[vero][basso]blend=all_mode=grainextract[manca];[m1][manca]blend=all_mode=grainmerge")
    # Per il resto i particolari li mette il motore: sommarli a quelli morbidi dell'originale farebbe un doppio bordo.
    # Dell'originale restano i colori, zona per zona, cosi' tra un pezzo e l'altro la tinta non cambia.
    pochi = f"scale={gw // 128 * 2}:{gh // 128 * 2}:flags=area+accurate_rnd+full_chroma_int"
    return (f"[0:v:0]{tempi}{_riempi(gw, gh)},format={pixel},split[m1][m2];[m2]{pochi}[suoi];"
            f"[1:v:0]{tempi}{_riempi(gw // 4, gh // 4)},format={pixel},{pochi}[veri];"
            f"[veri][suoi]blend=all_mode=grainextract,scale={gw}:{gh}:flags=bicubic+accurate_rnd[cambio];"
            "[m1][cambio]blend=all_mode=grainmerge")


async def ricuci_4k(grandi, inizi, totale, fps, originale, dest, cartella, annullato=lambda: False):
    """Unisce i pezzi in 4K sfumando le giunte. Se ne aprono solo due per volta: tutti insieme non starebbero in memoria."""
    d = await asyncio.to_thread(leggi, originale)
    misura = misure_4k(d["w"], d["h"])[1]
    pronto = f"fps={fps},{_riempi(*misura)},format=yuv420p,setpts=PTS-STARTPTS,settb=1/{fps}"
    tratti = []
    for i, inizio in enumerate(inizi):
        lungo = (inizi[i + 1] if i + 1 < len(inizi) else totale) - inizio
        if i:
            dopo = inizio - inizi[i - 1]  # dove comincia la parte in comune, dentro il pezzo di prima
            sfuma = min(PEZZO - dopo, lungo)
            ingressi = ["-i", grandi[i - 1], "-i", grandi[i]]
            filtro = (f"[0:v:0]{pronto},trim=start_frame={dopo}:end_frame={dopo + sfuma},setpts=PTS-STARTPTS[a];"
                      f"[1:v:0]{pronto}[b];[a][b]xfade=transition=fade:duration={sfuma / fps:.6f}:offset=0,")
        else:
            ingressi, filtro = ["-i", grandi[0]], f"[0:v:0]{pronto},"
        tratto = cartella / f"tratto{i:03d}.mp4"
        await comando([FFMPEG, "-y", *ingressi, "-filter_complex", f"{filtro}trim=end_frame={lungo},{_A_709}[v]",
                       "-map", "[v]", *_TRATTO, tratto], annullato)
        tratti.append(tratto)
    await _attacca(tratti, d, fps, originale, dest, cartella, annullato)


async def _attacca(tratti, d, fps, originale, dest, cartella, annullato):
    """Mette in fila i tratti gia' in 4K e li unisce all'originale, da cui prende anche l'audio."""
    elenco = cartella / "tratti.txt"
    elenco.write_text("".join(f"file '{t.name}'\n" for t in tratti), encoding="utf8")
    filtro = _con_originale(d["w"], d["h"], "yuv420p10le", f"fps={fps},setpts=N/{fps}/TB,settb=1/{fps},{_A_709},")
    await comando([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", elenco, "-i", originale, "-filter_complex",
                   f"{filtro},{_A_709}[v]", "-map", "[v]", *_x264(17, "fast"), "-map", "1:a:0?", *_AUDIO, dest], annullato)


def _scheda_vulkan(cartella):
    """Sui portatili ci sono due schede: sceglie quella NVIDIA."""
    prova = cartella / "prova.png"
    Image.new("RGB", (32, 32)).save(prova)
    try:
        r = subprocess.run([str(ESRGAN), "-i", str(prova), "-o", str(cartella / "prova2.png"), "-s", "4",
                            "-n", "realesrgan-x4plus", "-m", str(INGRANDITORE / "models")], capture_output=True,
                           text=True, errors="replace", timeout=300, stdin=subprocess.DEVNULL,
                           creationflags=sistema.SENZA_FINESTRA)
    except (OSError, subprocess.SubprocessError) as e:
        registra(f"ingranditore: {e!r}")
        raise Problema("L'ingranditore 4K non parte. Forse l'antivirus lo ha tolto: apri Impostazioni e tocca "
                       "«Controlla e ripara».") from e
    schede = dict(re.findall(r"^\[(\d+) ([^\]]+)\]", r.stderr, re.M))
    return next((i for i, nome in schede.items() if "nvidia" in nome.lower()), "auto")


async def ingrandisci_classico(origine, dest, fps, disegno, avanza, annullato=lambda: False):
    """Real-ESRGAN: un fotogramma alla volta. Funziona su qualunque scheda. fps=None per le foto."""
    cartella = cartella_lavoro()
    piccoli, grandi = cartella / "piccoli", cartella / "grandi"
    scheda = await asyncio.to_thread(_scheda_vulkan, cartella)
    d = {"w": 0, "h": 0} if fps is None else await asyncio.to_thread(leggi, origine)
    if fps is None:
        with Image.open(origine) as im:
            d["w"], d["h"] = im.size
    piccola, grande = misure_4k(d["w"], d["h"])
    # Se l'originale e' piu' grande si parte dalla misura piccola: x4 fa gia' il 4K. Una foto media invece puo' partire intera.
    entra = _riempi(*piccola) if _utile(d["w"], d["h"])[2] > (1.1 if fps else 1.6) else "null"
    modello = "realesr-animevideov3" if disegno and fps else "realesrgan-x4plus-anime" if disegno else "realesrgan-x4plus"
    totale = d.get("fotogrammi", 1) if fps is None else max(1, round(d["fotogrammi"] / d["fps"] * fps))
    tratti, fatti = [], 0
    while True:
        for c in (piccoli, grandi):
            shutil.rmtree(c, ignore_errors=True)
            c.mkdir()
        scelti = f"fps={fps},trim=start_frame={fatti}:end_frame={fatti + BLOCCO}," if fps else ""
        await comando([FFMPEG, "-y", "-i", origine, "-map", "0:v:0", "-vf", scelti + entra, "-fps_mode", "passthrough",
                       piccoli / "%05d.png"], annullato)
        quanti = len(os.listdir(piccoli))
        if not quanti:
            break
        await comando([ESRGAN, "-i", piccoli, "-o", grandi, "-s", "4", "-n", modello, "-m", INGRANDITORE / "models",
                       "-g", scheda, "-f", "jpg" if fps else "png", "-j", "1:1:2"], annullato,
                      lambda: avanza(min(0.95, (fatti + len(os.listdir(grandi))) / totale * 0.95)))
        if len(os.listdir(grandi)) != quanti:
            raise Problema("Il passaggio in 4K si è fermato a metà. Libera spazio sul disco e riprova.")
        if fps is None:
            await finisci_foto_4k(grandi / "00001.png", origine, dest, annullato)
            break
        tratti.append(cartella / f"tratto{len(tratti):03d}.mp4")
        await comando([FFMPEG, "-y", "-framerate", str(fps), "-i", grandi / "%05d.jpg", "-vf", f"{_riempi(*grande)},{_A_709}",
                       *_TRATTO, tratti[-1]], annullato)
        fatti += quanti
        if quanti < BLOCCO:
            break
    if fps:
        await _attacca(tratti, d, fps, origine, dest, cartella, annullato)
    shutil.rmtree(cartella, ignore_errors=True)


async def finisci_foto_4k(ingrandita, originale, dest, annullato=lambda: False):
    """L'immagine ingrandita alla misura giusta e unita all'originale."""
    with Image.open(originale) as im:
        w, h = im.size
    await comando([FFMPEG, "-y", "-i", ingrandita, "-i", originale, "-filter_complex",
                   f"{_con_originale(w, h, 'gbrp10le')},format=rgb24[v]", "-map", "[v]", "-frames:v", "1", "-update", "1", dest],
                  annullato)


async def video_da_foto(foto, dest, annullato=lambda: False):
    """Un video fermo di PEZZO fotogrammi: cosi' anche le foto possono usare il motore del 4K."""
    with Image.open(foto) as im:
        misura = misure_4k(*im.size)[0]
    await comando([FFMPEG, "-y", "-loop", "1", "-framerate", "30", "-i", foto, "-frames:v", str(PEZZO), "-vf",
                   f"{_riempi(*misura)},{_A_709}", *_SENZA_PERDITE, dest], annullato)
