"""Tutto quello che si fa con ffmpeg: leggere, tagliare, unire, portare in 4K, aggiungere l'audio."""
import asyncio
import math
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path

import imageio_ffmpeg
from PIL import Image

import sistema
from comune import ESRGAN, INGRANDITORE, LAVORO, Annullato, Problema, registra

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
# Le etichette dei colori fanno vedere lo stesso video uguale su iPhone, PC e televisore.
_COLORI = ["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
           "-color_range", "tv"]
_A_709 = "scale=out_color_matrix=bt709:out_range=tv"
# I video dell'iPhone spesso sono HDR: senza questo passaggio diventerebbero grigi e slavati.
_DA_HDR = ("zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:param=0.6:desat=0,"
           "zscale=t=bt709:m=bt709:r=tv,format=yuv420p")
_AUDIO = ["-c:a", "aac", "-b:a", "192k"]
PEZZO = 31      # fotogrammi per volta nel 4K: di piu' non entra in 6 GB
SOVRAPPOSTI = 4  # fotogrammi in comune tra un pezzo e l'altro, sfumati per non vedere la giunta


def _x264(crf, preset="medium"):
    return ["-c:v", "libx264", "-preset", preset, "-crf", str(crf), *_COLORI, "-movflags", "+faststart"]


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
            "hdr": bool(re.search(r"arib-std-b67|smpte2084", entrata))}


def formato_di(w, h):
    return "orizzontale" if w > h * 1.15 else "verticale" if h > w * 1.15 else "quadrato"


def _riempi(w, h):
    """Porta alla misura esatta tagliando i bordi in piu', mai deformando."""
    return f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1"


async def importa(origine, dest, secondi, annullato=lambda: False):
    """Un video caricato diventa un MP4 che si apre dappertutto, al massimo in 4K."""
    d = await asyncio.to_thread(leggi, origine)
    k = min(1, 3840 / max(d["w"], d["h"]))
    colori = _DA_HDR if d["hdr"] else _A_709
    await comando([FFMPEG, "-y", "-i", origine, "-map", "0:v:0", "-map", "0:a:0?", "-t", secondi, "-vf",
                   f"scale={round(d['w'] * k / 2) * 2}:{round(d['h'] * k / 2) * 2}:flags=lanczos,setsar=1,{colori}",
                   *_x264(15, "fast"), *_AUDIO, dest], annullato)


async def copertina(video, dest, annullato=lambda: False):
    """L'immagine ferma che si vede nella galleria."""
    await comando([FFMPEG, "-y", "-i", video, "-vf", "scale=720:720:force_original_aspect_ratio=decrease:flags=lanczos",
                   "-frames:v", "1", "-q:v", "3", "-update", "1", dest], annullato)


async def ultimo_fotogramma(video, dest, annullato=lambda: False):
    await comando([FFMPEG, "-y", "-sseof", "-0.6", "-i", video, "-map", "0:v:0", "-update", "1", dest], annullato)


# Nei filtri il tempo si conta in fotogrammi interi (settb=1/fps): con i microsecondi un fotogramma usciva doppio.
async def unisci(pezzi, dest, misura, fps, annullato=lambda: False, togli_primo=False, dissolvenza=0.0):
    """Attacca piu' video. togli_primo: il primo fotogramma ripete l'ultimo del pezzo prima.

    dissolvenza: secondi di sfumatura tra una scena e l'altra (0 = taglio netto).
    """
    w, h = misura
    dati = [await asyncio.to_thread(leggi, p) for p in pezzi]
    con_audio = any(d["audio"] for d in dati)
    ingressi, filtri = [], []
    for i, (p, d) in enumerate(zip(pezzi, dati)):
        ingressi += ["-i", p]
        taglia = "trim=start_frame=1," if togli_primo and i else ""
        filtri.append(f"[{i}:v:0]{_riempi(w, h)},fps={fps},{taglia}setpts=PTS-STARTPTS,format=yuv420p,settb=1/{fps}[v{i}]")
        if con_audio:
            durata = d["fotogrammi"] / d["fps"] - (1 / fps if taglia else 0)
            d["utili"] = durata
            sorgente = (f"[{i}:a:0]atrim=start={1 / fps if taglia else 0:.5f},asetpts=PTS-STARTPTS," if d["audio"] else
                        "anullsrc=r=48000:cl=stereo,")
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


async def metti_audio(video, audio, dest, annullato=lambda: False, volume=1.0):
    """Sostituisce l'audio: il video non viene toccato, quindi non perde qualita'."""
    d = await asyncio.to_thread(leggi, video)
    fine = d["fotogrammi"] / d["fps"]
    filtro = (f"[1:a]volume={volume},atrim=0:{fine:.3f},apad,atrim=0:{fine:.3f},"
              f"afade=t=in:d=0.08,afade=t=out:st={max(0, fine - 0.6):.3f}:d=0.6[a]")
    await comando([FFMPEG, "-y", "-i", video, "-i", audio, "-filter_complex", filtro, "-map", "0:v:0", "-map", "[a]",
                   "-c:v", "copy", *_AUDIO, "-movflags", "+faststart", dest], annullato)


# ---------------------------------------------------------------- 4K

def misura_piccola(formato):
    return {"orizzontale": (960, 540), "verticale": (540, 960), "quadrato": (540, 540)}[formato]


def tagli(fotogrammi):
    """Dove inizia ogni pezzo: tutti lunghi PEZZO, con almeno SOVRAPPOSTI fotogrammi in comune."""
    if fotogrammi <= PEZZO:
        return [0]
    k = max(2, math.ceil((fotogrammi - SOVRAPPOSTI) / (PEZZO - SOVRAPPOSTI)))
    return [round(i * (fotogrammi - PEZZO) / (k - 1)) for i in range(k)]


async def taglia_per_4k(video, formato, fps, cartella, annullato=lambda: False):
    """Prepara i pezzi piccoli da ridisegnare. Restituisce [(file, primo fotogramma)] e il totale."""
    w, h = misura_piccola(formato)
    intero = cartella / "intero.mp4"
    await comando([FFMPEG, "-y", "-i", video, "-map", "0:v:0", "-vf",
                   f"fps={fps},{_riempi(w, h)},tpad=stop_mode=clone:stop={PEZZO},{_A_709}",
                   "-c:v", "libx264", "-preset", "veryfast", "-qp", "0", *_COLORI, intero], annullato)
    totale = (await asyncio.to_thread(leggi, intero))["fotogrammi"] - PEZZO
    pezzi = []
    for i, inizio in enumerate(tagli(totale)):
        p = cartella / f"pezzo{i:03d}.mp4"
        await comando([FFMPEG, "-y", "-i", intero, "-vf",
                       f"trim=start_frame={inizio}:end_frame={inizio + PEZZO},setpts=PTS-STARTPTS",
                       "-c:v", "libx264", "-preset", "veryfast", "-qp", "0", *_COLORI, p], annullato)
        pezzi.append((p, inizio))
    intero.unlink()
    return pezzi, totale


async def ricuci_4k(grandi, inizi, totale, misura, fps, originale, dest, annullato=lambda: False):
    """Unisce i pezzi in 4K sfumando le giunte e rimette l'audio dell'originale."""
    w, h = misura
    ingressi, filtri = [], []
    for i, p in enumerate(grandi):
        ingressi += ["-i", p]
        filtri.append(f"[{i}:v:0]fps={fps},{_riempi(w, h)},format=yuv420p,setpts=PTS-STARTPTS,settb=1/{fps}[v{i}]")
    passo = "[v0]"
    for i in range(1, len(grandi)):
        comuni = inizi[i - 1] + PEZZO - inizi[i]
        filtri.append(f"{passo}[v{i}]xfade=transition=fade:duration={comuni / fps:.6f}:offset={inizi[i] / fps:.6f}[x{i}]")
        passo = f"[x{i}]"
    filtri.append(f"{passo}trim=end_frame={totale},{_A_709}[v]")
    await comando([FFMPEG, "-y", *ingressi, "-i", originale, "-filter_complex", ";".join(filtri), "-map", "[v]",
                   "-map", f"{len(grandi)}:a:0?", *_AUDIO, *_x264(17, "fast"), dest], annullato)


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


async def ingrandisci_classico(origine, dest, misura, fps, disegno, avanza, annullato=lambda: False):
    """Real-ESRGAN: un fotogramma alla volta. Funziona su qualunque scheda. fps=None per le foto."""
    cartella = cartella_lavoro()
    piccoli, grandi = cartella / "piccoli", cartella / "grandi"
    piccoli.mkdir()
    grandi.mkdir()
    scheda = await asyncio.to_thread(_scheda_vulkan, cartella)
    w, h = misura
    if fps is None:
        shutil.copy(origine, piccoli / "00001.png")
    else:
        await comando([FFMPEG, "-y", "-i", origine, "-map", "0:v:0", "-vf", f"fps={fps}", piccoli / "%05d.png"], annullato)
    totale = len(os.listdir(piccoli))
    est = "png" if fps is None else "jpg"
    modello = "realesr-animevideov3" if disegno and fps else "realesrgan-x4plus-anime" if disegno else "realesrgan-x4plus"
    await comando([ESRGAN, "-i", piccoli, "-o", grandi, "-s", "4", "-n", modello, "-m", INGRANDITORE / "models",
                   "-g", scheda, "-f", est, "-j", "1:1:2"], annullato,
                  lambda: avanza(len(os.listdir(grandi)) / totale * 0.95))
    if len(os.listdir(grandi)) != totale:
        raise Problema("Il passaggio in 4K si è fermato a metà. Libera spazio sul disco e riprova.")
    if fps is None:
        await comando([FFMPEG, "-y", "-i", grandi / "00001.png", "-vf", _riempi(w, h), "-update", "1", dest], annullato)
    else:
        await comando([FFMPEG, "-y", "-framerate", str(fps), "-i", grandi / "%05d.jpg", "-i", origine, "-vf",
                       f"{_riempi(w, h)},{_A_709}", "-map", "0:v:0", "-map", "1:a:0?", *_AUDIO, *_x264(17, "fast"), dest],
                      annullato)
    shutil.rmtree(cartella, ignore_errors=True)


async def adatta_foto_4k(origine, dest, misura, annullato=lambda: False):
    await comando([FFMPEG, "-y", "-i", origine, "-vf", _riempi(*misura), "-frames:v", "1", "-update", "1", dest], annullato)


async def video_da_foto(foto, dest, misura, annullato=lambda: False):
    """Un video fermo di PEZZO fotogrammi: cosi' anche le foto possono usare il motore del 4K."""
    w, h = misura
    await comando([FFMPEG, "-y", "-loop", "1", "-framerate", "30", "-i", foto, "-frames:v", str(PEZZO), "-vf",
                   f"{_riempi(w, h)},{_A_709}", "-c:v", "libx264", "-preset", "veryfast", "-qp", "0", *_COLORI, dest], annullato)


def nome_libero(cartella: Path, base, est):
    """Un nome leggibile che non sovrascrive nulla."""
    base = re.sub(r"[^\w]+", "-", base.lower(), flags=re.A).strip("-")[:40] or "studio"
    n = cartella / f"{base}{est}"
    i = 2
    while n.exists():
        n = cartella / f"{base}-{i}{est}"
        i += 1
    return n
