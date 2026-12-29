"""Studio Video: pagina web locale + coda dei lavori. Avvia da solo il motore (ComfyUI)."""
import asyncio
import io
import json
import os
import random
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import uuid
import webbrowser
from pathlib import Path

import aiohttp
import imageio_ffmpeg
from aiohttp import web
from PIL import Image, ImageOps

import flussi
from comune import BASE, COMFY, CREAZIONI, ESRGAN, INGRANDITORE, MOTORE, modelli_mancanti

PORTA = int(os.environ.get("STUDIO_PORTA", 7860))
PROVA = bool(os.environ.get("STUDIO_PROVA"))
CPU = bool(os.environ.get("STUDIO_CPU"))
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
INGRESSO = MOTORE / "ingresso"
USCITA = MOTORE / "uscita"
LAVORO = MOTORE / "lavoro"
ARCHIVIO = CREAZIONI / "archivio.json"
ACCESSO = MOTORE / "accesso.json"
FINITI = ("fatto", "errore", "annullato")


class Annullato(Exception):
    pass


class Problema(Exception):
    """Errore con un messaggio gia' adatto a chi usa l'app."""


def porta_libera():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def indirizzo_locale():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # non invia nulla: serve solo a scegliere la scheda di rete
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def scrivi_json(percorso, dati):
    temp = percorso.with_suffix(".tmp")
    temp.write_text(json.dumps(dati, ensure_ascii=False, indent=1), encoding="utf8")
    os.replace(temp, percorso)


# ---------------------------------------------------------------- motore

class Motore:
    def __init__(self):
        self.proc = None
        self.url = None
        self.sess = None

    def avvia(self):
        porta = porta_libera()
        self.url = f"http://127.0.0.1:{porta}"
        cmd = [sys.executable, str(COMFY / "main.py"), "--listen", "127.0.0.1", "--port", str(porta),
               "--disable-auto-launch", "--disable-api-nodes",
               "--input-directory", str(INGRESSO), "--output-directory", str(USCITA)]
        if CPU:
            cmd.append("--cpu")
        self.log = open(MOTORE / "motore.log", "w", encoding="utf8", errors="replace")
        self.proc = subprocess.Popen(cmd, cwd=COMFY, stdout=self.log, stderr=subprocess.STDOUT)

    async def pronto(self):
        if self.proc is None or self.proc.poll() is not None:
            self.avvia()
        for _ in range(300):
            if self.proc.poll() is not None:
                raise Problema("Il motore non parte. Mandami il file motore/motore.log.")
            try:
                async with self.sess.get(self.url + "/api/system_stats") as r:
                    if r.status == 200:
                        return
            except aiohttp.ClientError:
                pass
            await asyncio.sleep(1)
        raise Problema("Il motore ci mette troppo a partire. Chiudi e riapri il programma.")

    async def esegui(self, grafo, lavoro):
        """Esegue una ricetta e restituisce il percorso del file creato."""
        await self.pronto()
        cid = uuid.uuid4().hex
        async with self.sess.ws_connect(f"{self.url}/ws?clientId={cid}", max_msg_size=0) as ws:
            async with self.sess.post(self.url + "/api/prompt", json={"prompt": grafo, "client_id": cid}) as r:
                risposta = await r.json()
                if r.status != 200:
                    print("Ricetta rifiutata:", json.dumps(risposta)[:2000])
                    raise Problema("Il motore ha rifiutato la richiesta. Riapri INSTALLA.bat e riprova.")
            pid = risposta["prompt_id"]
            while True:
                if lavoro.get("annulla"):
                    await self.sess.post(self.url + "/api/queue", json={"delete": [pid]})
                    await self.sess.post(self.url + "/api/interrupt", json={"prompt_id": pid})
                    raise Annullato
                try:
                    m = await ws.receive(timeout=2)
                except asyncio.TimeoutError:
                    m = None
                if m is not None:
                    if m.type == aiohttp.WSMsgType.TEXT:
                        d = json.loads(m.data)
                        dati = d.get("data") or {}
                        if d.get("type") == "progress" and dati.get("max", 0) > 1:
                            lavoro["avanzamento"] = round(dati["value"] / dati["max"], 3)
                        if d.get("type") not in ("execution_success", "execution_error", "execution_interrupted"):
                            continue
                    elif m.type != aiohttp.WSMsgType.BINARY:
                        raise Problema("Il motore si è chiuso, forse per poca memoria. Prova con Bozza o 3 secondi.")
                    else:
                        continue
                async with self.sess.get(f"{self.url}/api/history/{pid}") as r:
                    storia = (await r.json()).get(pid)
                if not storia:
                    continue
                stato = storia.get("status", {})
                if stato.get("status_str") == "error":
                    dettagli = json.dumps(stato.get("messages", []))
                    print("Errore del motore:", dettagli[-3000:])
                    if re.search(r"out of memory|OutOfMemory|allocat", dettagli, re.I):
                        raise Problema("Memoria della scheda insufficiente. Prova con Bozza o 3 secondi.")
                    raise Problema("Il motore ha dato un errore. Mandami il file motore/motore.log.")
                for nodo in storia.get("outputs", {}).values():
                    for elenco in nodo.values():
                        for f in elenco if isinstance(elenco, list) else []:
                            if isinstance(f, dict) and f.get("type") == "output":
                                return USCITA / f.get("subfolder", "") / f["filename"]
                raise Problema("Il motore ha finito senza creare nulla. Riprova.")

    async def libera(self):
        """Svuota la memoria della scheda prima di usarla per il 4K."""
        if self.proc and self.proc.poll() is None:
            try:
                await self.sess.post(self.url + "/api/free", json={"unload_models": True, "free_memory": True})
                await asyncio.sleep(3)
            except aiohttp.ClientError:
                pass

    def chiudi(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()


motore = Motore()


# ---------------------------------------------------------------- lavori

class Coda:
    def __init__(self):
        self.lavori = json.loads(ARCHIVIO.read_text(encoding="utf8")) if ARCHIVIO.exists() else []
        for l in self.lavori:
            if l["stato"] not in FINITI:
                l["stato"], l["errore"] = "errore", "Il programma è stato chiuso prima della fine."
        self.sveglia = asyncio.Event()

    def salva(self):
        scrivi_json(ARCHIVIO, self.lavori)

    def trova(self, id_):
        for l in self.lavori:
            if l["id"] == id_:
                return l
        raise web.HTTPNotFound()

    def aggiungi(self, **campi):
        l = {"id": uuid.uuid4().hex[:12], "stato": "in coda", "creato": time.time(), "avanzamento": 0, **campi}
        self.lavori.append(l)
        self.salva()
        self.sveglia.set()
        return l

    async def ciclo(self):
        while True:
            l = next((x for x in self.lavori if x["stato"] == "in coda"), None)
            if l is None:
                self.sveglia.clear()
                await self.sveglia.wait()
                continue
            l["stato"], l["iniziato"] = "in corso", time.time()
            try:
                l["file"] = await LAVORI[l["tipo"]](l)
                l["stato"], l["avanzamento"] = "fatto", 1
            except Annullato:
                l["stato"] = "annullato"
            except Problema as e:
                l["stato"], l["errore"] = "errore", str(e)
            except Exception as e:
                print("Errore imprevisto:", repr(e))
                l["stato"], l["errore"] = "errore", "Errore imprevisto. Mandami una foto della finestra nera."
            l["durata"] = round(time.time() - l["iniziato"])
            l.pop("annulla", None)
            shutil.rmtree(LAVORO, ignore_errors=True)
            self.salva()


async def comando(args, lavoro, controlla=None):
    """Lancia un programma esterno; si ferma se l'utente annulla."""
    LAVORO.mkdir(parents=True, exist_ok=True)
    with open(LAVORO / "comando.log", "wb") as log:
        proc = subprocess.Popen([str(a) for a in args], stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
        try:
            while proc.poll() is None:
                if lavoro.get("annulla"):
                    raise Annullato
                if controlla:
                    controlla()
                await asyncio.sleep(0.5)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    if proc.returncode:
        print((LAVORO / "comando.log").read_text(errors="replace")[-2000:])
        raise Problema("Un passaggio non è riuscito. Controlla di avere spazio libero sul disco e riprova.")


def prepara_foto(origine, misura, nome):
    INGRESSO.mkdir(parents=True, exist_ok=True)
    with Image.open(origine) as im:
        ImageOps.fit(ImageOps.exif_transpose(im).convert("RGB"), misura, Image.LANCZOS).save(INGRESSO / nome)
    return nome


def archivia(origine, lavoro):
    dest = CREAZIONI / (lavoro["id"] + origine.suffix)
    shutil.move(origine, dest)
    return dest.name


async def fai_video(l):
    misura = flussi.MISURE[l["qualita"]][l["formato"]]
    n = flussi.DURATE[l["secondi"]]
    foto = prepara_foto(CREAZIONI / l["foto"], misura, l["id"] + ".png") if l.get("foto") else None
    prompt = flussi.testo(l["idea"], l["stile"], l["camera"])
    g = (flussi.finto("video", misura, n, l["seme"]) if PROVA else
         flussi.video(prompt, misura, n, flussi.PASSI[l["qualita"]], l["seme"], foto))
    return archivia(await motore.esegui(g, l), l)


async def fai_foto(l):
    misura = flussi.MISURE_FOTO[l["formato"]]
    g = (flussi.finto("foto", misura, 1, l["seme"]) if PROVA else
         flussi.foto(flussi.testo(l["idea"], l["stile"]), misura, l["seme"]))
    return archivia(await motore.esegui(g, l), l)


async def allunga(l):
    """Riparte dall'ultimo fotogramma e attacca il nuovo pezzo in fondo."""
    origine = CREAZIONI / l["origine_file"]
    misura = flussi.MISURE[l["qualita"]][l["formato"]]
    LAVORO.mkdir(parents=True, exist_ok=True)
    ultimo = LAVORO / "ultimo.png"
    await comando([FFMPEG, "-y", "-sseof", "-0.5", "-i", origine, "-update", "1", ultimo], l)
    foto = prepara_foto(ultimo, misura, l["id"] + ".png")
    prompt = flussi.testo(l["idea"], l["stile"], l["camera"])
    n = flussi.DURATE["5"]
    g = (flussi.finto("video", misura, n, l["seme"]) if PROVA else
         flussi.video(prompt, misura, n, flussi.PASSI[l["qualita"]], l["seme"], foto))
    pezzo = await motore.esegui(g, l)
    dest = CREAZIONI / (l["id"] + ".mp4")
    # Il primo fotogramma nuovo e' uguale all'ultimo vecchio: si toglie.
    filtro = ("[0:v]setsar=1[a];[1:v]trim=start_frame=1,setpts=PTS-STARTPTS,setsar=1[b];"
              f"[a][b]concat=n=2:v=1[c];[c]fps={flussi.FPS}[v]")
    await comando([FFMPEG, "-y", "-i", origine, "-i", pezzo, "-filter_complex", filtro, "-map", "[v]",
                   "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", dest], l)
    pezzo.unlink(missing_ok=True)
    return dest.name


def scheda_vulkan():
    """Sui portatili ci sono due schede: sceglie quella NVIDIA."""
    prova = LAVORO / "prova.png"
    Image.new("RGB", (32, 32)).save(prova)
    r = subprocess.run([str(ESRGAN), "-i", str(prova), "-o", str(LAVORO / "prova2.png"), "-s", "4",
                        "-n", "realesrgan-x4plus", "-m", str(INGRANDITORE / "models")],
                       capture_output=True, text=True, errors="replace", timeout=300)
    schede = dict(re.findall(r"^\[(\d+) ([^\]]+)\]", r.stderr, re.M))
    return next((i for i, nome in schede.items() if "nvidia" in nome.lower()), "auto")


async def porta_4k(l):
    origine = CREAZIONI / l["origine_file"]
    w, h = flussi.MISURE_4K[l["formato"]]
    LAVORO.mkdir(parents=True, exist_ok=True)
    piccoli, grandi = LAVORO / "piccoli", LAVORO / "grandi"
    piccoli.mkdir()
    grandi.mkdir()
    await motore.libera()
    scheda = await asyncio.to_thread(scheda_vulkan)
    e_foto = origine.suffix == ".png"
    if e_foto:
        shutil.copy(origine, piccoli / "00001.png")
    else:
        await comando([FFMPEG, "-y", "-i", origine, "-fps_mode", "passthrough", piccoli / "%05d.png"], l)
    totale = len(list(piccoli.iterdir()))

    def avanza():
        l["avanzamento"] = round(len(os.listdir(grandi)) / totale * 0.95, 3)

    est = "png" if e_foto else "jpg"
    await comando([ESRGAN, "-i", piccoli, "-o", grandi, "-s", "4", "-n", "realesrgan-x4plus",
                   "-m", INGRANDITORE / "models", "-g", scheda, "-f", est, "-j", "1:1:2"], l, avanza)
    if len(list(grandi.iterdir())) != totale:
        raise Problema("Il passaggio in 4K si è fermato a metà. Libera spazio sul disco e riprova.")
    adatta = f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1"
    if e_foto:
        dest = CREAZIONI / (l["id"] + ".png")
        await comando([FFMPEG, "-y", "-i", grandi / "00001.png", "-vf", adatta, "-update", "1", dest], l)
    else:
        dest = CREAZIONI / (l["id"] + ".mp4")
        await comando([FFMPEG, "-y", "-framerate", flussi.FPS, "-i", grandi / "%05d.jpg", "-vf", adatta,
                       "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                       "-movflags", "+faststart", dest], l)
    return dest.name


LAVORI = {"video": fai_video, "foto": fai_foto, "allunga": allunga, "4k": porta_4k}


# ---------------------------------------------------------------- accesso con PIN

def carica_accesso():
    if ACCESSO.exists():
        return json.loads(ACCESSO.read_text())
    a = {"pin": f"{secrets.randbelow(10**6):06d}", "chiave": secrets.token_urlsafe(32)}
    scrivi_json(ACCESSO, a)
    return a


accesso = {}
sbagliati = []


@web.middleware
async def guardia(req, handler):
    if req.path.startswith(("/api/", "/file/")) and req.path != "/api/entra":
        if not secrets.compare_digest(req.cookies.get("chiave", "").encode(), accesso["chiave"].encode()):
            raise web.HTTPUnauthorized()
    return await handler(req)


def con_cookie(risposta):
    risposta.set_cookie("chiave", accesso["chiave"], max_age=31536000, httponly=True, samesite="Strict")
    return risposta


async def entra(req):
    ora = time.time()
    sbagliati[:] = [t for t in sbagliati if ora - t < 300]
    if len(sbagliati) >= 10:
        return web.json_response({"errore": "Troppi tentativi. Aspetta 5 minuti."}, status=429)
    pin = str((await req.json()).get("pin", "")).strip()
    if not secrets.compare_digest(pin.encode(), accesso["pin"].encode()):
        sbagliati.append(ora)
        return web.json_response({"errore": "PIN sbagliato."}, status=403)
    return con_cookie(web.json_response({"ok": True}))


async def pagina(req):
    chiave = req.query.get("k")
    if chiave and secrets.compare_digest(chiave.encode(), accesso["chiave"].encode()):
        return con_cookie(web.Response(status=302, headers={"Location": "/"}))
    return web.FileResponse(Path(__file__).parent / "static" / "index.html", headers={"Cache-Control": "no-cache"})


# ---------------------------------------------------------------- API

coda = None


def no(messaggio):
    return web.json_response({"errore": messaggio}, status=400)


async def opzioni(req):
    return web.json_response({
        "stili": list(flussi.STILI), "camera": list(flussi.CAMERA), "pin": accesso["pin"],
        "indirizzo": f"http://{indirizzo_locale()}:{PORTA}"})


async def elenco(req):
    return web.json_response([{k: v for k, v in l.items() if k != "annulla"} for l in reversed(coda.lavori)])


async def carica(req):
    dati = await req.read()
    try:
        with Image.open(io.BytesIO(dati)) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((2048, 2048))
            nome = f"foto-{uuid.uuid4().hex[:12]}.png"
            im.save(CREAZIONI / nome)
            formato = "orizzontale" if im.width > im.height * 1.15 else "verticale" if im.height > im.width * 1.15 else "quadrato"
    except Exception:
        return no("Questa foto non si apre. Usa una foto JPG o PNG.")
    return web.json_response({"foto": nome, "formato": formato})


async def crea(req):
    d = await req.json()
    tipo, idea = d.get("tipo"), str(d.get("idea", "")).strip()[:2000]
    if tipo not in ("video", "foto"):
        return no("Richiesta non valida.")
    if not idea:
        return no("Scrivi prima cosa vuoi vedere.")
    campi = {"stile": d.get("stile", "Nessuno"), "formato": d.get("formato", "orizzontale")}
    if campi["stile"] not in flussi.STILI or campi["formato"] not in flussi.MISURE_FOTO:
        return no("Richiesta non valida.")
    if tipo == "video":
        campi |= {"camera": d.get("camera", "Libera"), "qualita": d.get("qualita", "bozza"),
                  "secondi": str(d.get("secondi", "3")), "foto": d.get("foto")}
        if (campi["camera"] not in flussi.CAMERA or campi["qualita"] not in flussi.MISURE
                or campi["secondi"] not in flussi.DURATE):
            return no("Richiesta non valida.")
        f = campi["foto"]
        if f and (not re.fullmatch(r"[\w-]+\.png", str(f)) or not (CREAZIONI / f).exists()):
            return no("La foto non c'è più. Caricala di nuovo.")
    return web.json_response(coda.aggiungi(tipo=tipo, idea=idea, seme=random.randrange(2**32), **campi))


async def da_esistente(req):
    l = coda.trova(req.match_info["id"])
    azione = req.match_info["azione"]
    if l["stato"] != "fatto":
        return no("Aspetta che sia pronto.")
    if l["tipo"] == "4k" or (azione == "allunga" and l["tipo"] == "foto"):
        return no("Qui non si può fare.")
    if not (CREAZIONI / l["file"]).exists():
        return no("Il file non c'è più sul PC.")
    campi = {k: l[k] for k in ("idea", "stile", "formato", "camera", "qualita") if k in l}
    if azione == "allunga":
        campi["idea"] = str((await req.json()).get("idea") or l["idea"]).strip()[:2000]
    return web.json_response(coda.aggiungi(tipo=azione, origine_file=l["file"], seme=random.randrange(2**32), **campi))


async def annulla(req):
    l = coda.trova(req.match_info["id"])
    if l["stato"] == "in coda":
        l["stato"] = "annullato"
        coda.salva()
    elif l["stato"] == "in corso":
        l["annulla"] = True
    return web.json_response({"ok": True})


async def elimina(req):
    l = coda.trova(req.match_info["id"])
    if l["stato"] not in FINITI:
        return no("Prima annullalo.")
    if any(x["stato"] not in FINITI and l.get("file") and l["file"] in (x.get("origine_file"), x.get("foto"))
           for x in coda.lavori):
        return no("Un altro lavoro lo sta usando. Aspetta che finisca.")
    if l.get("file"):
        (CREAZIONI / l["file"]).unlink(missing_ok=True)
    coda.lavori.remove(l)
    coda.salva()
    return web.json_response({"ok": True})


async def file(req):
    nome = req.match_info["nome"]
    percorso = CREAZIONI / nome
    if not re.fullmatch(r"[\w-]+\.(png|mp4)", nome) or not percorso.exists():
        raise web.HTTPNotFound()
    testate = {}
    if "scarica" in req.query:
        testate["Content-Disposition"] = f'attachment; filename="{nome}"'
    return web.FileResponse(percorso, headers=testate)


async def ciclo_vita(app):
    global coda
    motore.sess = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=None, connect=5))
    coda = Coda()
    motore.avvia()
    compito = asyncio.create_task(coda.ciclo())
    print(f"\n  STUDIO VIDEO è acceso. Lascia aperta questa finestra.\n\n"
          f"  Sul PC:      http://localhost:{PORTA}\n"
          f"  Sull'iPhone: http://{indirizzo_locale()}:{PORTA}   PIN: {accesso['pin']}\n")
    if not PROVA:
        webbrowser.open(f"http://localhost:{PORTA}/?k={accesso['chiave']}")
    yield
    compito.cancel()
    motore.chiudi()
    await motore.sess.close()


def crea_app():
    app = web.Application(middlewares=[guardia], client_max_size=40 * 1024 * 1024)
    app.add_routes([
        web.get("/", pagina), web.post("/api/entra", entra), web.get("/api/opzioni", opzioni),
        web.get("/api/lavori", elenco), web.post("/api/carica", carica), web.post("/api/crea", crea),
        web.post("/api/lavori/{id}/{azione:4k|allunga}", da_esistente),
        web.post("/api/lavori/{id}/annulla", annulla), web.post("/api/lavori/{id}/elimina", elimina),
        web.get("/file/{nome}", file)])
    app.cleanup_ctx.append(ciclo_vita)
    return app


if __name__ == "__main__":
    if not COMFY.exists() or (modelli_mancanti() and not PROVA):
        sys.exit("Manca ancora qualcosa: apri INSTALLA.bat e lascialo finire.")
    for c in (CREAZIONI, INGRESSO, USCITA):
        c.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(LAVORO, ignore_errors=True)
    accesso.update(carica_accesso())
    try:
        web.run_app(crea_app(), host="0.0.0.0", port=PORTA, print=None)
    except OSError:
        sys.exit("Il programma è già aperto in un'altra finestra.")
