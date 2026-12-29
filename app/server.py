"""Studio Video: la pagina web (PC e iPhone), le richieste e l'avvio di tutto il resto."""
import asyncio
import io
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import uuid
import webbrowser

import aiohttp
import segno
from aiohttp import web
from PIL import Image, ImageOps

import aggiorna
import catalogo
import flussi
import frasi
import installazione
import montaggio
import preset
import rapporto
import sistema
from comune import ALTRO, APP, BASE, CREAZIONI, INGRESSO, MOTORE, PROVA, USCITA, WINDOWS, Problema, impostazione, \
    leggi_json, registra, scrivi_json
from lavori import FINITI, TEMPI, Lavori, trova_file
from motore import Motore

ACCESSO = MOTORE / "accesso.json"
STATICO = APP / "static"
VERSIONE = (APP / "versione.txt").read_text().strip()
PORTE = range(int(os.environ.get("STUDIO_PORTA", 7860)), int(os.environ.get("STUDIO_PORTA", 7860)) + 10)
RIAVVIA, CHIUDI = 42, 0
FOTO_MASSIMA, VIDEO_MASSIMO = 60 * 2**20, 700 * 2**20
VIDEO_SECONDI = 60  # i video caricati piu' lunghi vengono accorciati: il 4K durerebbe ore

motore = Motore()
installa = installazione.Installazione()
coda = None
accesso = {}
sbagliati = []
uscita = {"codice": CHIUDI}
app_accesa = {}
_pc = {"quando": 0, "dati": None}


# ---------------------------------------------------------------- accesso

def carica_accesso():
    a = leggi_json(ACCESSO, {})
    if not a:
        a = {"pin": f"{secrets.randbelow(10**6):06d}", "chiave": secrets.token_urlsafe(32)}
        scrivi_json(ACCESSO, a)
    return a


def dal_pc(req):
    """La richiesta arriva dal PC stesso (e non dal telefono)?"""
    try:
        return ipaddress.ip_address(req.remote or "").is_loopback
    except ValueError:
        return False


def _ospite_valido(req):
    """Accetta solo l'indirizzo numerico o il nome di questo PC: blocca i siti che provano a fingersi lui."""
    nome = req.host.rsplit(":", 1)[0].strip("[]").lower()
    try:
        ipaddress.ip_address(nome)
        return True
    except ValueError:
        return nome in ("localhost", socket.gethostname().lower(), socket.gethostname().lower() + ".local")


def _chiave_giusta(valore):
    return secrets.compare_digest((valore or "").encode(), accesso["chiave"].encode())


@web.middleware
async def guardia(req, handler):
    if not _ospite_valido(req):
        raise web.HTTPForbidden(text="Usa l'indirizzo mostrato nel programma.")
    if req.path.startswith(("/api/", "/file/", "/anteprima/")) and req.path not in ("/api/entra", "/api/ciao"):
        if not _chiave_giusta(req.cookies.get("chiave")):
            raise web.HTTPUnauthorized()
        if not dal_pc(req) and not impostazione("telefono"):
            impostazione("telefono", "si")
    try:
        r = await handler(req)
    except Problema as e:
        return no(str(e))
    if req.path.startswith("/statico/"):  # dopo un aggiornamento la pagina deve prendere subito i file nuovi
        r.headers["Cache-Control"] = "public, max-age=604800" if req.path.endswith((".jpg", ".woff2")) else "no-cache"
    r.headers.setdefault("X-Content-Type-Options", "nosniff")
    r.headers.setdefault("Referrer-Policy", "no-referrer")
    return r


def con_cookie(risposta):
    risposta.set_cookie("chiave", accesso["chiave"], max_age=31536000, httponly=True, samesite="Strict")
    return risposta


async def entra(req):
    ora = time.time()
    sbagliati[:] = [t for t in sbagliati if ora - t < 300]
    if len(sbagliati) >= 10:
        return no("Troppi tentativi. Aspetta 5 minuti.", 429)
    pin = re.sub(r"\D", "", str((await corpo(req)).get("pin", "")))
    if not secrets.compare_digest(pin.encode(), accesso["pin"].encode()):
        sbagliati.append(ora)
        return no("PIN sbagliato.", 403)
    return con_cookie(web.json_response({"ok": True}))


async def pagina(req):
    if _chiave_giusta(req.query.get("k")):
        return con_cookie(web.Response(status=302, headers={"Location": "/"}))
    return web.FileResponse(STATICO / "index.html", headers={
        "Cache-Control": "no-cache", "Content-Security-Policy":
        "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; frame-ancestors 'none'"})


async def ciao(req):
    return web.json_response({"app": "studio-video", "cartella": str(BASE) if dal_pc(req) else ""})


# ---------------------------------------------------------------- aiuti

def no(messaggio, stato=400):
    return web.json_response({"errore": messaggio}, status=stato)


async def corpo(req):
    if not req.can_read_body:
        return {}
    try:
        d = await req.json()
    except ValueError:
        raise Problema("Richiesta non valida.") from None
    return d if isinstance(d, dict) else {}


def lavoro_di(req):
    l = coda.trova(req.match_info["id"])
    if l is None:
        raise Problema("Non c'è più.")
    return l


def scelta(d, nome, valide, base):
    v = str(d.get(nome) or base)
    if v not in valide:
        raise Problema("Richiesta non valida.")
    return v


def idea_di(d, obbligatoria=True, nome="idea"):
    t = re.sub(r"\s+", " ", str(d.get(nome) or "")).strip()[:1500]
    if obbligatoria and len(t) < 3:
        raise Problema("Scrivi prima cosa vuoi vedere.")
    if frasi.vietato(t):
        raise Problema("Questo programma non crea immagini intime o sessuali. Prova con un'altra idea.")
    return t


def file_di(nome):
    """Controlla che il nome venga dalla nostra galleria: mai un percorso scelto da fuori."""
    if nome in (None, ""):
        return None
    if not re.fullmatch(r"[\w-]+\.(png|jpg|mp4)", str(nome), re.A) or not trova_file(nome).exists():
        raise Problema("La foto non c'è più. Caricala di nuovo.")
    return str(nome)


def serve(*pacchetti):
    for p in pacchetti:
        if not installazione.pronto_per(p):
            nome = catalogo.PER_ID[p]["nome"]
            raise Problema(f"«{nome}» si sta ancora scaricando: riprova tra un po'." if installa.attiva() and p in
                           installa.scelti else f"Serve il pacchetto «{nome}»: lo aggiungi da Impostazioni.")


def preset_di(d, *generi):
    esito = {}
    for g in generi:
        v = str(d.get(g) or "")
        if not preset.esiste(g, v):
            raise Problema("Richiesta non valida.")
        esito[g] = v
    return esito


def suono_di(d):
    """'' = niente, 'auto' = dalla scena, un id pronto, oppure 'musica'."""
    s = str(d.get("suono") or "")
    if s and s not in ("auto",) and not preset.esiste("suono", s):
        raise Problema("Richiesta non valida.")
    if s:
        serve("suoni")
    return s


def opzioni_video(d):
    m = scelta(d, "motore", flussi.MISURE_VIDEO, "veloce")
    serve("video", *([m] if m != "veloce" else []))
    return {"motore": m, "secondi": scelta(d, "secondi", flussi.DURATE, "5"), "quattrok": bool(d.get("quattrok")),
            "formato": scelta(d, "formato", flussi.MISURE_FOTO, "orizzontale"), "suono": suono_di(d)}


# ---------------------------------------------------------------- creare

async def crea(req):
    d = await corpo(req)
    tipo = scelta(d, "tipo", CREA, "video")
    if sum(l["stato"] not in FINITI for l in coda.elenco) >= 40:
        raise Problema("Ci sono già 40 lavori in fila: aspetta che ne finisca qualcuno.")
    fatti = await CREA[tipo](d)
    return web.json_response([coda.pubblico(l) for l in fatti])


async def _crea_foto(d):
    serve("immagini")
    campi = preset_di(d, "stile", "luce") | {"formato": scelta(d, "formato", flussi.MISURE_FOTO, "orizzontale"),
                                              "idea": idea_di(d), "pronta": str(d.get("pronta") or "")[:20]}
    return [coda.aggiungi("foto", **campi) for _ in range(int(scelta(d, "quante", ("1", "2", "4"), "1")))]


async def _crea_ritocco(d):
    serve("ritocco")
    foto = file_di(d.get("foto"))
    if not foto:
        raise Problema("Scegli prima la foto da modificare.")
    altre = [file_di(a) for a in (d.get("altre") or [])[:2] if a]
    return [coda.aggiungi("ritocco", idea=idea_di(d), foto=foto, altre=altre)]


async def _crea_video(d):
    foto = file_di(d.get("foto"))
    campi = opzioni_video(d) | preset_di(d, "stile", "luce", "camera", "effetto")
    if not foto:
        serve("immagini")
    idea = idea_di(d, obbligatoria=not foto) or "Il soggetto si muove in modo naturale"
    return [coda.aggiungi("video", idea=idea, foto=foto, foto_fine=file_di(d.get("foto_fine")) if foto else None,
                          pronta=str(d.get("pronta") or "")[:20], **campi)]


async def _crea_storia(d):
    serve("immagini")
    campi = opzioni_video(d) | preset_di(d, "stile", "luce")
    scene = [{"idea": idea_di(s), **preset_di(s, "camera", "effetto")} for s in (d.get("scene") or [])[:8]
             if isinstance(s, dict) and str(s.get("idea") or "").strip()]
    if len(scene) < 2:
        raise Problema("Scrivi almeno due scene.")
    if d.get("stesso"):
        serve("ritocco")
    return [coda.aggiungi("storia", idea=idea_di(d, False) or scene[0]["idea"], scene=scene, stesso=bool(d.get("stesso")),
                          dissolvenza=bool(d.get("dissolvenza")), foto=file_di(d.get("foto")), **campi)]


async def _crea_copione(d):
    serve("immagini")
    return [coda.aggiungi("copione", idea=idea_di(d), quante=int(scelta(d, "quante", list("23456"), "4")))]


async def _crea_unisci(d):
    pezzi = [coda.trova(str(i)) for i in (d.get("pezzi") or [])[:12]]
    if len(pezzi) < 2 or any(not p or p["stato"] != "fatto" or not str(p.get("file")).endswith(".mp4") for p in pezzi):
        raise Problema("Scegli almeno due video finiti.")
    return [coda.aggiungi("unisci", idea=pezzi[0]["idea"], pezzi=[p["file"] for p in pezzi],
                          dissolvenza=bool(d.get("dissolvenza")))]


CREA = {"foto": _crea_foto, "ritocco": _crea_ritocco, "video": _crea_video, "storia": _crea_storia,
        "copione": _crea_copione, "unisci": _crea_unisci}


async def azione(req):
    l, cosa = lavoro_di(req), req.match_info["azione"]
    d = await corpo(req)
    if cosa == "annulla":
        coda.annulla(l)
        return web.json_response({"ok": True})
    if cosa == "cuore":
        l["cuore"] = not l.get("cuore")
        coda.salva()
        return web.json_response({"ok": True})
    if cosa == "elimina":
        if l["stato"] not in FINITI:
            raise Problema("Prima annullalo.")
        if coda.in_uso(l):
            raise Problema("Un altro lavoro lo sta usando: aspetta che finisca.")
        coda.elimina(l)
        return web.json_response({"ok": True})
    copia = {k: v for k, v in l.items() if k in (
        "idea", "stile", "luce", "formato", "camera", "effetto", "motore", "secondi", "foto", "foto_fine", "altre", "suono",
        "quattrok", "pronta", "testi", "stesso", "dissolvenza", "pezzi", "origine_file", "origine", "quante")}
    if cosa == "rifai":
        if l["stato"] not in FINITI or l["tipo"] == "importato":
            raise Problema("Aspetta che sia finito.")
        if l["tipo"] == "storia":
            copia["scene"] = [{k: v for k, v in s.items() if k != "scena"} for s in l["scene"]]
        return web.json_response([coda.pubblico(coda.aggiungi(l["tipo"], **copia))])
    if l["stato"] != "fatto" or not l.get("file") or not trova_file(l["file"]).exists():
        raise Problema("Il file non c'è: aspetta che sia pronto.")
    video = l["file"].endswith(".mp4")
    base = {k: copia[k] for k in ("idea", "stile", "formato") if k in copia} | {"origine_file": l["file"], "origine": l["id"]}
    if cosa == "4k":
        if max(l.get("misura") or [0]) >= 2160 and min(l["misura"]) >= 2160:
            raise Problema("È già in 4K.")
        nuovo = coda.aggiungi("4k", **base)
    elif not video:
        raise Problema("Questo si può fare solo con i video.")
    elif cosa == "suono":
        serve("suoni")
        testo = idea_di(d, False, "testo")
        nuovo = coda.aggiungi("suono", **base | ({"idea": testo} if testo else {}), suono=suono_di(d) or "auto")
    else:  # allunga
        campi = opzioni_video({**l, "suono": "", "quattrok": False, **d, "formato": l["formato"]})
        nuovo = coda.aggiungi("allunga", **base | {"idea": idea_di(d, False) or l["idea"]} | campi |
                              preset_di(d, "camera", "effetto"))
    return web.json_response([coda.pubblico(nuovo)])


async def carica(req):
    """Una foto (corpo della richiesta) oppure un video con ?video=1."""
    if req.query.get("video"):
        return await _carica_video(req)
    dati = bytearray()
    async for pezzo in req.content.iter_chunked(2**20):
        dati += pezzo
        if len(dati) > FOTO_MASSIMA:
            raise Problema("La foto è troppo grande.")

    def salva():
        with Image.open(io.BytesIO(dati)) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((2560, 2560), Image.LANCZOS)
            nome = f"foto-{uuid.uuid4().hex[:12]}.png"
            im.save(ALTRO / nome)
            return {"foto": nome, "formato": montaggio.formato_di(*im.size), "misura": list(im.size)}
    try:
        return web.json_response(await asyncio.to_thread(salva))
    except Exception:
        return no("Questa foto non si apre. Usa una foto JPG o PNG.")


async def _carica_video(req):
    cartella = MOTORE / "temp"
    cartella.mkdir(parents=True, exist_ok=True)
    grezzo = cartella / f"caricato-{uuid.uuid4().hex[:8]}"
    try:
        presi = 0
        with open(grezzo, "wb") as f:
            async for pezzo in req.content.iter_chunked(2**20):
                presi += len(pezzo)
                if presi > VIDEO_MASSIMO:
                    raise Problema("Il video è troppo grande: al massimo 700 MB.")
                f.write(pezzo)
        dati = await asyncio.to_thread(montaggio.leggi, grezzo)
        id_ = uuid.uuid4().hex[:12]
        nome = f"video-{id_[:5]}.mp4"
        w, h = dati["w"], dati["h"]
        k = min(1, 3840 / max(w, h))
        await montaggio.comando([montaggio.FFMPEG, "-y", "-i", grezzo, "-map", "0:v:0", "-map", "0:a:0?", "-t", VIDEO_SECONDI,
                                 "-vf", f"scale={round(w * k / 2) * 2}:{round(h * k / 2) * 2}:flags=lanczos,setsar=1,"
                                 "scale=out_color_matrix=bt709:out_range=tv", *montaggio._x264(15, "fast"), "-c:a", "aac",
                                 "-b:a", "192k", CREAZIONI / nome])
        dati = await asyncio.to_thread(montaggio.leggi, CREAZIONI / nome)
        await montaggio.copertina(CREAZIONI / nome, ALTRO / f"{id_}.jpg")
    finally:
        grezzo.unlink(missing_ok=True)
    l = {"id": id_, "tipo": "importato", "stato": "fatto", "creato": round(time.time()), "idea": "Video caricato",
         "file": nome, "miniatura": f"{id_}.jpg", "misura": [dati["w"], dati["h"]], "fps": dati["fps"],
         "durata_video": dati["secondi"], "audio": dati["audio"], "formato": montaggio.formato_di(dati["w"], dati["h"]),
         "seme": 0}
    coda.elenco.append(l)
    coda.salva()
    return web.json_response(coda.pubblico(l))


# ---------------------------------------------------------------- stato, file

def pronti():
    return {p["id"]: installazione.pronto_per(p["id"]) for p in catalogo.PACCHETTI}


async def stato(req):
    """Chiesto ogni secondo dalla pagina: l'elenco dei lavori viaggia solo quando e' cambiato."""
    r = {"v": coda.versione, "installazione": installa.pubblico(), "pronti": pronti(), "si_accende": motore.si_accende,
         "attivo": coda.pubblico(coda.attivo) if coda.attivo else None, "versione": VERSIONE,
         "domanda_spento": bool(impostazione("domanda_spento") == "si")}
    if req.query.get("v") != str(coda.versione):
        r["lavori"] = [coda.pubblico(l) for l in reversed(coda.elenco)]
        r["tempi"] = leggi_json(TEMPI, {})
    return web.json_response(r)


async def opzioni(req):
    porta = req.app["porta"]
    indirizzi = [f"http://{ip}:{porta}" for ip in sistema.indirizzi_locali()]
    return web.json_response(preset.per_app() | {
        "versione": VERSIONE, "pin": accesso["pin"], "indirizzi": indirizzi, "dal_pc": dal_pc(req), "windows": WINDOWS,
        "telefono": impostazione("telefono") == "si", "traduci": impostazione("traduci") != "no",
        "metodo_4k": impostazione("metodo_4k") or "auto",
        "speciali": sorted(catalogo.EFFETTI_EXTRA) if installazione.pronto_per("effetti") else []})


async def anteprima(req):
    if not coda.anteprima:
        raise web.HTTPNotFound()
    return web.Response(body=coda.anteprima, content_type="image/jpeg", headers={"Cache-Control": "no-store"})


async def file(req):
    nome = req.match_info["nome"]
    if not re.fullmatch(r"[\w-]+\.(png|jpg|mp4)", nome, re.A) or not (p := trova_file(nome)).exists():
        raise web.HTTPNotFound()
    testate = {"Cache-Control": "private, max-age=31536000, immutable"}
    if "scarica" in req.query:
        testate["Content-Disposition"] = f'attachment; filename="{nome}"'
    return web.FileResponse(p, headers=testate)


# ---------------------------------------------------------------- computer, installazione, impostazioni

async def computer(req):
    if time.time() - _pc["quando"] > 30 or "ora" in req.query:
        _pc.update(quando=time.time(), dati=await asyncio.to_thread(sistema.riassunto, BASE))
    pc = dict(_pc["dati"])
    pc["pacchetti"] = await asyncio.to_thread(installazione.elenco_pacchetti, pc)
    pc["componenti_gb"] = 0 if installazione.python_pronto() else catalogo.COMPONENTI_GB
    pc["margine_gb"] = installazione.MARGINE_GB
    pc["modelli_gb"] = await asyncio.to_thread(installazione.spazio_modelli)
    pc["ora"] = await asyncio.to_thread(sistema.corrente_scheda)
    return web.json_response(pc)


async def installa_ora(req):
    d = await corpo(req)
    cosa = req.match_info["cosa"]
    if cosa == "avvia":
        if "pacchetti" in d:
            ids = [str(i) for i in d["pacchetti"] if str(i) in catalogo.PER_ID]
            for i in list(ids):
                if v := catalogo.PER_ID[i].get("vuole"):
                    ids.append(v)
            installa.scegli(ids)
        elif not installa.scelti:
            installa.scegli([p["id"] for p in catalogo.PACCHETTI if p.get("consigliato")])
        sistema.non_dormire(True, "installazione")
        installa.avvia()
    elif cosa == "pausa":
        installa.pausa()
    elif cosa == "ripara":
        if coda.attivo:
            raise Problema("Aspetta che finisca il lavoro in corso.")
        await asyncio.to_thread(motore.chiudi)
        await asyncio.to_thread(installa.ripara)
    elif cosa == "togli":
        id_ = scelta(d, "pacchetto", [p["id"] for p in catalogo.PACCHETTI if not p.get("serve")], "")
        if coda.attivo or installa.attiva():
            raise Problema("Aspetta che finisca quello che è in corso.")
        await asyncio.to_thread(motore.chiudi)
        await asyncio.to_thread(installa.togli, id_)
    return web.json_response(installa.pubblico())


async def imposta(req):
    d = await corpo(req)
    valide = {"traduci": ("si", "no"), "metodo_4k": ("auto", "classico"), "domanda_spento": ("no",)}
    for k, v in d.items():
        if v not in valide.get(k, ()):
            raise Problema("Richiesta non valida.")
        impostazione(k, v)
    if d.get("domanda_spento") and req.query.get("da_solo"):  # il PC si e' spento da solo: si riparte prudenti
        impostazione("prudenza", max(2, int(impostazione("prudenza") or 0)))
        uscita["codice"] = RIAVVIA
        asyncio.get_running_loop().call_later(0.5, _ferma)
    return web.json_response({"ok": True})


async def telefono(req):
    """Chiede a Windows di lasciar passare il telefono (una sola volta, con la conferma di Windows)."""
    if not dal_pc(req):
        raise Problema("Questo tasto va premuto sul PC.")
    if WINDOWS:
        script = APP / "permetti_rete.ps1"
        dentro = f"-NoProfile -ExecutionPolicy Bypass -File \"{script}\""
        comando = ["powershell", "-NoProfile", "-Command",
                   f"$p = Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '{dentro}'; "
                   "exit $p.ExitCode"]
        r = await asyncio.to_thread(subprocess.run, comando, capture_output=True, timeout=300,
                                    creationflags=sistema.SENZA_FINESTRA)
        if r.returncode:
            registra(f"permesso di rete non dato: {r.stderr[-500:]!r}")
            raise Problema("Windows non ha dato il permesso. Riprova e tocca «Sì» quando Windows lo chiede.")
    impostazione("rete", "si")
    return web.json_response({"ok": True})


async def qr(req):
    indirizzo = str(req.query.get("i", ""))
    if not any(indirizzo == ip for ip in sistema.indirizzi_locali()):
        raise web.HTTPNotFound()
    f = io.BytesIO()
    segno.make(f"http://{indirizzo}:{req.app['porta']}/?k={accesso['chiave']}", error="m").save(
        f, kind="svg", scale=8, border=3, dark="#1b1220", light="#fff")
    return web.Response(body=f.getvalue(), content_type="image/svg+xml", headers={"Cache-Control": "no-store"})


async def fai_rapporto(req):
    testo = await asyncio.to_thread(rapporto.scrivi, coda.elenco, installa.pubblico(), VERSIONE)
    return web.Response(text=testo, headers={
        "Content-Disposition": 'attachment; filename="rapporto-studio-video.txt"'} if "scarica" in req.query else {})


async def cartella(req):
    if not dal_pc(req) or not WINDOWS:
        raise Problema("La cartella si apre solo dal PC.")
    os.startfile(CREAZIONI)
    return web.json_response({"ok": True})


async def novita(req):
    return web.json_response(await asyncio.to_thread(aggiorna.controlla, VERSIONE))


async def fai_aggiornamento(req):
    if coda.attivo or installa.attiva():
        raise Problema("Aspetta che finisca quello che è in corso, poi aggiorna.")
    await asyncio.to_thread(aggiorna.applica, VERSIONE)
    uscita["codice"] = RIAVVIA
    asyncio.get_running_loop().call_later(0.5, _ferma)
    return web.json_response({"ok": True})


async def spegni(req):
    uscita["codice"] = RIAVVIA if req.match_info["come"] == "riavvia" else CHIUDI
    asyncio.get_running_loop().call_later(0.5, _ferma)
    return web.json_response({"ok": True})


_fine = None


def _ferma():
    _fine.set()


# ---------------------------------------------------------------- avvio

def crea_app(porta):
    app = web.Application(middlewares=[guardia], client_max_size=2**20)
    app["porta"] = porta
    app.add_routes([
        web.get("/", pagina), web.static("/statico", STATICO), web.get("/api/ciao", ciao), web.post("/api/entra", entra),
        web.get("/api/stato", stato), web.get("/api/opzioni", opzioni), web.get("/api/computer", computer),
        web.post("/api/crea", crea), web.post("/api/carica", carica),
        web.post("/api/lavori/{id}/{azione:4k|allunga|suono|rifai|annulla|elimina|cuore}", azione),
        web.post("/api/installa/{cosa:avvia|pausa|ripara|togli}", installa_ora), web.post("/api/imposta", imposta),
        web.post("/api/telefono", telefono), web.get("/api/qr", qr), web.get("/api/rapporto", fai_rapporto),
        web.post("/api/cartella", cartella), web.get("/api/aggiorna", novita), web.post("/api/aggiorna", fai_aggiornamento),
        web.post("/api/{come:spegni|riavvia}", spegni), web.get("/anteprima/{n}", anteprima), web.get("/file/{nome}", file)])
    return app


def gia_aperto():
    """Se il programma e' gia' acceso restituisce la porta, cosi' si apre solo la pagina."""
    for porta in PORTE:
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
                    f"http://127.0.0.1:{porta}/api/ciao", timeout=1.5) as r:
                d = json.loads(r.read())
            if d.get("app") == "studio-video" and d.get("cartella") == str(BASE):
                return porta
        except (OSError, ValueError):
            pass
    return None


def apri_porta():
    for porta in PORTE:
        s = socket.socket()
        if not WINDOWS:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        elif hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            s.bind(("0.0.0.0", porta))
            return s, porta
        except OSError:
            s.close()
    raise SystemExit("Non trovo una porta libera. Riavvia il PC e riprova.")


def _spento_male():
    """Il PC si e' riacceso mentre un lavoro era a meta': forse il driver lo ha fatto spegnere."""
    a_meta = [l for l in leggi_json(ALTRO / "archivio.json", []) if l["stato"] == "in corso"]
    if a_meta and sistema.acceso_da() > a_meta[-1]["creato"]:
        impostazione("domanda_spento", "si")


async def principale():
    global coda, _fine
    _fine = asyncio.Event()
    s, porta = apri_porta()
    montaggio.pulisci_lavoro()
    shutil.rmtree(INGRESSO, ignore_errors=True)
    shutil.rmtree(USCITA, ignore_errors=True)
    for c in (CREAZIONI, ALTRO, INGRESSO, USCITA):
        c.mkdir(parents=True, exist_ok=True)
    accesso.update(carica_accesso())
    _spento_male()
    motore.sess = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=None, connect=5), trust_env=False)
    coda = Lavori(motore)
    giro = asyncio.create_task(coda.ciclo())
    corridore = web.AppRunner(crea_app(porta), access_log=None)
    await corridore.setup()
    await web.SockSite(corridore, s).start()
    loop = asyncio.get_running_loop()
    installa.finita = lambda: loop.call_soon_threadsafe(
        lambda: sistema.non_dormire(installa.attiva(), "installazione"))
    if installazione.motore_pronto() and installazione.pronto_per("immagini"):
        app_accesa["accensione"] = asyncio.create_task(_accendi())  # si tiene il riferimento finche' non finisce
    if installa.da_riprendere():
        sistema.non_dormire(True, "installazione")
        installa.avvia()
    indirizzi = sistema.indirizzi_locali()
    print(f"\n  STUDIO VIDEO acceso. Lascia aperta questa finestra (puoi ridurla a icona).\n\n"
          f"  Sul PC:       http://127.0.0.1:{porta}\n" + "".join(
              f"  Sull'iPhone:  http://{ip}:{porta}   PIN: {accesso['pin']}\n" for ip in indirizzi[:2]) +
          "\n  Per spegnerlo: chiudi questa finestra.\n", flush=True)
    registra(f"avvio versione {VERSIONE} sulla porta {porta}")
    if not PROVA and not os.environ.get("STUDIO_SENZA_BROWSER"):
        webbrowser.open(f"http://127.0.0.1:{porta}/?k={accesso['chiave']}")
    try:
        await _fine.wait()
    finally:
        installa.pausa()
        giro.cancel()
        await asyncio.gather(giro, return_exceptions=True)
        await asyncio.to_thread(motore.chiudi)
        await motore.sess.close()
        await corridore.cleanup()


async def _accendi():
    try:
        await motore.pronto()
    except (Problema, Exception) as e:
        registra(f"il motore non si e' acceso all'avvio: {e!r}")


if __name__ == "__main__":
    sistema.niente_pausa_con_clic()
    if porta := gia_aperto():
        print("Il programma è già aperto: apro la pagina.")
        webbrowser.open(f"http://127.0.0.1:{porta}/?k={leggi_json(ACCESSO, {}).get('chiave', '')}")
        sys.exit(0)
    try:
        asyncio.run(principale())
    except KeyboardInterrupt:
        pass
    sys.exit(uscita["codice"])
