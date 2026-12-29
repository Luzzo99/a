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

# Con il ciclo «Selector» di Windows l'invio diretto dei file riusa la stessa memoria: a un telefono lento
# arriverebbero video con dei pezzi sbagliati. Va detto prima di caricare aiohttp.
os.environ["AIOHTTP_NOSENDFILE"] = "1"

import aiohttp  # noqa: E402
import segno  # noqa: E402
from aiohttp import web  # noqa: E402
from PIL import Image, ImageCms, ImageOps

import aggiorna
import catalogo
import flussi
import frasi
import installazione
import montaggio
import preset
import rapporto
import sistema
from comune import ALTRO, APP, BASE, CREAZIONI, INGRESSO, MOTORE, PROVA, USCITA, WINDOWS, Problema, dimentica, \
    impostazione, leggi_json, registra, ricorda, ricordo, scrivi_json
from lavori import FINITI, Lavori, misura_foto, trova_file
from motore import Motore

PAGINA_DRIVER = "https://www.nvidia.com/it-it/drivers/"
AVVIO = round(time.time() * 1000)  # cambia a ogni apertura: la pagina capisce che deve ricaricarsi
ACCESSO = MOTORE / "accesso.json"
PORTA = MOTORE / "porta.json"  # dove risponde il programma aperto adesso
STATICO = APP / "static"
VERSIONE = (APP / "versione.txt").read_text().strip()
PORTE = range(int(os.environ.get("STUDIO_PORTA", 7860)), int(os.environ.get("STUDIO_PORTA", 7860)) + 10)
RISERVA = range(17860, 17870)
RIAVVIA, CHIUDI = 42, 0
FOTO_MASSIMA, VIDEO_MASSIMO = 60 * 2**20, 700 * 2**20
VIDEO_CARICATO = "Video caricato"  # l'idea dei video che non abbiamo creato noi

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
    except (web.HTTPException, ConnectionError):  # le risposte normali, e chi se ne va a meta'
        raise
    except Exception as e:
        registra(f"errore interno in {req.path}: {e!r}\n{sistema.traccia()}")
        return no("Qualcosa non ha funzionato. Riprova.", 500)
    if req.path.startswith("/statico/"):  # dopo un aggiornamento la pagina deve prendere subito i file nuovi
        r.headers["Cache-Control"] = "public, max-age=604800" if req.path.endswith((".jpg", ".woff2")) else "no-cache"
    r.headers.setdefault("X-Content-Type-Options", "nosniff")
    r.headers.setdefault("Referrer-Policy", "no-referrer")
    return r


def con_cookie(risposta):
    risposta.set_cookie("chiave", accesso["chiave"], max_age=31536000, httponly=True, samesite="Strict")
    return risposta


async def entra(req):
    pin, ora = re.sub(r"\D", "", str((await corpo(req)).get("pin", ""))), time.time()
    # Da qui in poi nessuna attesa: cento richieste insieme devono contare come cento tentativi.
    sbagliati[:] = [t for t in sbagliati if ora - t < 300]
    if len(sbagliati) >= 10:
        return no("Troppi tentativi. Aspetta 5 minuti.", 429)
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
    t = str(d.get(nome) or "").encode("utf8", "ignore").decode()  # mezza faccina (un emoji tagliato) non si puo' salvare
    t = re.sub(r"\s+", " ", t).strip()[:1500]
    if obbligatoria and len(t) < 3:
        raise Problema("Scrivi prima cosa vuoi vedere.")
    if frasi.vietato(t):
        raise Problema(frasi.NO_INTIMO)
    return t


def elenco_di(d, nome):
    v = d.get(nome)
    return v if isinstance(v, list) else []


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
    if sum(l["stato"] not in FINITI for l in coda.elenco) >= 40:
        raise Problema("Ci sono già 40 lavori in fila: aspetta che ne finisca qualcuno.")
    nuovi = CREA[scelta(d, "tipo", CREA, "video")](d)
    return web.json_response([coda.pubblico(coda.aggiungi(l)) for l in nuovi])


async def stima(req):
    """Quanto ci vorra', da scrivere sul tasto prima di premerlo."""
    d = await corpo(req)
    tempi = [coda.stima(l) for l in CREA[scelta(d, "tipo", CREA, "video")](d)]
    return web.json_response({"secondi": None if None in tempi else sum(tempi)})


def _crea_foto(d):
    serve("immagini")
    campi = preset_di(d, "stile", "luce") | {"formato": scelta(d, "formato", flussi.MISURE_FOTO, "orizzontale"),
                                              "idea": idea_di(d), "pronta": str(d.get("pronta") or "")[:20]}
    return [coda.nuovo("foto", **campi) for _ in range(int(scelta(d, "quante", ("1", "2", "4"), "1")))]


def _crea_ritocco(d):
    serve("ritocco")
    foto = file_di(d.get("foto"))
    if not foto:
        raise Problema("Scegli prima la foto da modificare.")
    altre = [file_di(a) for a in elenco_di(d, "altre")[:2] if a]
    return [coda.nuovo("ritocco", idea=idea_di(d), foto=foto, altre=altre)]


def _crea_video(d):
    foto = file_di(d.get("foto"))
    campi = opzioni_video(d) | preset_di(d, "stile", "luce", "camera", "effetto")
    if not foto:
        serve("immagini")
    idea = idea_di(d, obbligatoria=not foto) or "Il soggetto si muove in modo naturale"
    fine = file_di(d.get("foto_fine")) if foto and campi["motore"] == "massima" else None  # gli altri non la sanno usare
    intera = bool(foto and d.get("intera"))  # il video prende la forma della foto invece di tagliarla
    if intera:
        campi["formato"] = montaggio.formato_di(*misura_foto(foto))
    return [coda.nuovo("video", idea=idea, foto=foto, foto_fine=fine, intera=intera,
                       pronta=str(d.get("pronta") or "")[:20], **campi)]


def _crea_storia(d):
    serve("immagini")
    campi = opzioni_video(d) | preset_di(d, "stile", "luce")
    scene = [{"idea": idea_di(s), **preset_di(s, "camera", "effetto")} for s in elenco_di(d, "scene")[:8]
             if isinstance(s, dict) and str(s.get("idea") or "").strip()]
    if len(scene) < 2:
        raise Problema("Scrivi almeno due scene.")
    if d.get("stesso"):
        serve("ritocco")
    return [coda.nuovo("storia", idea=idea_di(d, False) or scene[0]["idea"], scene=scene, stesso=bool(d.get("stesso")),
                       dissolvenza=bool(d.get("dissolvenza")), foto=file_di(d.get("foto")), **campi)]


def _crea_copione(d):
    serve("immagini")
    return [coda.nuovo("copione", idea=idea_di(d), quante=int(scelta(d, "quante", list("23456"), "4")))]


def _crea_unisci(d):
    pezzi = [coda.trova(str(i)) for i in elenco_di(d, "pezzi")]
    if len(pezzi) > 12:
        raise Problema("Al massimo 12 video per volta: unisci i primi 12, poi aggiungi gli altri.")
    if len(pezzi) < 2 or any(not p or p["stato"] != "fatto" or not str(p.get("file")).endswith(".mp4") for p in pezzi):
        raise Problema("Scegli almeno due video finiti.")
    return [coda.nuovo("unisci", idea=pezzi[0]["idea"], pezzi=[p["file"] for p in pezzi],
                       dissolvenza=bool(d.get("dissolvenza")))]


CREA = {"foto": _crea_foto, "ritocco": _crea_ritocco, "video": _crea_video, "storia": _crea_storia,
        "copione": _crea_copione, "unisci": _crea_unisci}


async def azione(req):
    l, cosa = lavoro_di(req), req.match_info["azione"]
    d = await corpo(req)
    if cosa in ("annulla", "cuore", "elimina", "riprova"):
        await _gestisci(l, cosa)
        return web.json_response({"ok": True})
    copia = {k: v for k, v in l.items() if k in (
        "idea", "prima", "testo_suono", "stile", "luce", "formato", "camera", "effetto", "motore", "secondi", "foto",
        "foto_fine", "altre", "suono", "quattrok", "pronta", "testi", "stesso", "dissolvenza", "pezzi", "origine_file",
        "origine", "quante", "intera")}
    if cosa == "rifai":
        if l["stato"] not in FINITI or l["tipo"] == "importato":
            raise Problema("Aspetta che sia finito.")
        _ci_sono_ancora(l)
        if "poca memoria" in l.get("nota", ""):  # la nota diceva di chiudere i programmi e rifarlo: si riprova al massimo
            ricorda(f"misura_{l.get('motore', 'veloce')}", 0, 0)
        if "metodo semplice" in l.get("nota", ""):
            ricorda("quattrok_no", 0, 0)
        if l["tipo"] == "storia":
            copia["scene"] = [{k: v for k, v in s.items() if k != "scena"} for s in l["scene"]]
        return web.json_response([coda.pubblico(coda.aggiungi(coda.nuovo(l["tipo"], **copia)))])
    if l["stato"] != "fatto" or not l.get("file") or not trova_file(l["file"]).exists():
        raise Problema("Il file non c'è: aspetta che sia pronto.")
    video = l["file"].endswith(".mp4")
    base = {k: copia[k] for k in ("idea", "prima", "stile", "formato") if k in copia} | {
        "origine_file": l["file"], "origine": l["id"]}
    if cosa == "4k":
        if montaggio.in_4k(*l["misura"]):
            raise Problema("È già in 4K.")
        nuovo = coda.nuovo("4k", **base)
    elif not video:
        raise Problema("Questo si può fare solo con i video.")
    elif cosa == "suono":
        serve("suoni")
        testo, suono = idea_di(d, False, "testo"), suono_di(d) or "auto"
        if suono == "auto" and not testo and l["idea"] == VIDEO_CARICATO:
            raise Problema("Di un video caricato non so che cosa si vede: scrivi tu che suono vuoi.")
        nuovo = coda.nuovo("suono", **base, testo_suono=testo, suono=suono)
    else:  # allunga
        campi = opzioni_video({**l, "suono": "", "quattrok": False, **d, "formato": l["formato"]})
        idea = idea_di(d, False)
        conosciuta = l["idea"] if l["idea"] != VIDEO_CARICATO else ""
        if idea and conosciuta:  # la frase nuova da sola non dice piu' che cosa si vede
            base["prima"] = f"{l.get('prima', '')} {conosciuta}.".strip()[-600:]
        nuovo = coda.nuovo("allunga", **base | campi | preset_di(d, "camera", "effetto") | {
            "idea": idea or conosciuta or "Il soggetto continua a muoversi in modo naturale"})
    return web.json_response([coda.pubblico(coda.aggiungi(nuovo))])


async def _gestisci(l, cosa):
    if cosa == "annulla":
        coda.annulla(l)
    elif cosa == "cuore":
        l["cuore"] = not l.get("cuore")
        coda.salva()
    elif cosa == "riprova":
        if l["stato"] != "errore" or l["tipo"] == "importato":
            raise Problema("Questo non si può riprovare.")
        _ci_sono_ancora(l)
        coda.riprova(l)
    else:
        if l["stato"] not in FINITI:
            raise Problema("Prima annullalo.")
        if coda.in_uso(l):
            raise Problema("Un altro lavoro lo sta usando: aspetta che finisca.")
        await coda.elimina(l)


def _ci_sono_ancora(l):
    if not all(trova_file(f).exists() for f in coda.sorgenti(l)):
        raise Problema("Il file di partenza è stato eliminato: non posso rifarlo.")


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
            im = _colori_normali(ImageOps.exif_transpose(im)).convert("RGB")
            im.thumbnail((2560, 2560), Image.LANCZOS)
            nome = f"foto-{uuid.uuid4().hex[:12]}.png"
            im.save(ALTRO / nome)
            return {"foto": nome, "formato": montaggio.formato_di(*im.size), "misura": list(im.size)}
    try:
        return web.json_response(await asyncio.to_thread(salva))
    except Exception:
        return no("Questa foto non si apre. Usa una foto JPG o PNG.")


def _colori_normali(im):
    """Le foto dell'iPhone usano colori piu' ampi: lette cosi' come sono, i motori le vedrebbero sbiadite."""
    profilo = im.info.get("icc_profile")
    if not profilo:
        return im
    try:
        return ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(profilo)), ImageCms.createProfile("sRGB"),
                                         outputMode="RGB")
    except (ImageCms.PyCMSError, OSError, ValueError):
        return im


async def _carica_video(req):
    """Si risponde appena il file e' arrivato: la preparazione va avanti anche se il telefono si blocca."""
    if (req.content_length or 0) > VIDEO_MASSIMO:
        raise Problema("Il video è troppo grande: al massimo 700 MB.")
    grezzo, presi = ALTRO / f"caricato-{uuid.uuid4().hex[:12]}.video", 0
    try:
        with open(grezzo, "wb") as f:
            async for pezzo in req.content.iter_chunked(2**20):
                presi += len(pezzo)
                if presi > VIDEO_MASSIMO:
                    raise Problema("Il video è troppo grande: al massimo 700 MB.")
                f.write(pezzo)
    except BaseException:
        grezzo.unlink(missing_ok=True)
        raise
    return web.json_response(coda.pubblico(coda.ricevi(grezzo)))


# ---------------------------------------------------------------- stato, file

def pronti():
    return {p["id"]: installazione.pronto_per(p["id"]) for p in catalogo.PACCHETTI}


async def stato(req):
    """Chiesto ogni secondo dalla pagina: l'elenco dei lavori viaggia solo quando e' cambiato."""
    r = {"v": coda.versione, "installazione": installa.pubblico(), "pronti": pronti(), "si_accende": motore.si_accende,
         "attivo": coda.pubblico(coda.attivo) if coda.attivo else None, "avvio": AVVIO,
         "domanda_spento": bool(impostazione("domanda_spento") == "si")}
    if req.query.get("v") != str(coda.versione):
        r["lavori"] = [coda.pubblico(l) for l in reversed(coda.elenco)]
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
    pc["componenti_gb"] = await asyncio.to_thread(installazione.motore_gb)
    pc["margine_gb"] = 0 if installa.a_fondo else installazione.MARGINE_GB
    pc["modelli_gb"] = await asyncio.to_thread(installazione.spazio_modelli)
    pc["ora"] = await asyncio.to_thread(sistema.corrente_scheda)
    return web.json_response(pc)


async def installa_ora(req):
    d = await corpo(req)
    cosa = req.match_info["cosa"]
    if cosa == "avvia":
        if "pacchetti" in d and not installa.attiva():  # mentre scarica la scelta non si cambia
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
        await asyncio.to_thread(installa.ripara)
        sistema.non_dormire(True, "installazione")
        await asyncio.to_thread(motore.chiudi)  # dopo: da adesso non puo' piu' riaccendersi finche' non e' tutto pronto
        dimentica()
        coda.dimentica()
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
    if d.get("metodo_4k") == "auto":  # chi lo riaccende vuole riprovarci davvero
        ricorda("quattrok_no", 0, 0)
    if d.get("domanda_spento") and req.query.get("da_solo"):  # il PC si e' spento da solo: si riparte prudenti
        ricorda("prudenza", max(2, ricordo("prudenza", 0)), 30)
        uscita["codice"] = RIAVVIA
        asyncio.get_running_loop().call_later(0.5, _ferma)
    return web.json_response({"ok": True})


async def telefono(req):
    """Chiede a Windows di lasciar passare il telefono (una sola volta, con la conferma di Windows)."""
    if not dal_pc(req):
        raise Problema("Questo tasto va premuto sul PC.")
    if WINDOWS:
        script = APP / "permetti_rete.ps1"
        dentro = f"-NoProfile -ExecutionPolicy Bypass -File \"{script}\"".replace("'", "''")
        comando = ["powershell", "-NoProfile", "-Command",
                   # Senza «Stop» un «No» alla domanda di Windows passerebbe per un sì.
                   "try { $p = Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop "
                   f"-ArgumentList '{dentro}'; exit $p.ExitCode }} catch {{ [Console]::Error.WriteLine($_); exit 1 }}"]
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


async def driver(req):
    """Apre sul PC la pagina da cui si scarica il driver: si puo' chiedere anche dal telefono."""
    await asyncio.to_thread(webbrowser.open, PAGINA_DRIVER)
    return web.json_response({"ok": True})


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
        web.post("/api/crea", crea), web.post("/api/stima", stima), web.post("/api/carica", carica),
        web.post("/api/lavori/{id}/{azione:4k|allunga|suono|rifai|riprova|annulla|elimina|cuore}", azione),
        web.post("/api/installa/{cosa:avvia|pausa|ripara|togli}", installa_ora), web.post("/api/imposta", imposta),
        web.post("/api/telefono", telefono), web.get("/api/qr", qr), web.get("/api/rapporto", fai_rapporto),
        web.post("/api/driver", driver), web.post("/api/cartella", cartella),
        web.get("/api/aggiorna", novita), web.post("/api/aggiorna", fai_aggiornamento),
        web.post("/api/{come:spegni|riavvia}", spegni), web.get("/anteprima/{n}", anteprima), web.get("/file/{nome}", file)])
    return app


def prendi_posto():
    """Un solo programma per cartella: due insieme si rovinerebbero i file a vicenda. None = c'e' gia'."""
    MOTORE.mkdir(parents=True, exist_ok=True)
    f = open(MOTORE / "aperto.lock", "a+b")
    try:
        if WINDOWS:
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return f
    except OSError:
        f.close()
        return None


def gia_aperto():
    """La porta del programma gia' acceso su questa cartella, se risponde."""
    porta = leggi_json(PORTA, 0)
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
                f"http://127.0.0.1:{porta}/api/ciao", timeout=5) as r:
            d = json.loads(r.read())
        return porta if d.get("app") == "studio-video" and d.get("cartella") == str(BASE) else None
    except (OSError, ValueError):
        return None


def _risponde(porta):
    """Un altro programma sta gia' usando questa porta? Chi c'e' risponde subito."""
    try:
        socket.create_connection(("127.0.0.1", porta), 0.4).close()
        return True
    except OSError:
        return False


def apri_porta():
    """Sempre la stessa porta, se si puo': l'icona sull'iPhone e la pagina aperta puntano li'.

    Niente SO_EXCLUSIVEADDRUSE: dopo un riavvio Windows terrebbe la porta occupata finche' non scadono i
    collegamenti di prima. Per questo si controlla anche dopo averla presa: qualcuno potrebbe usarla solo su 127.0.0.1.
    """
    # Windows a volte mette da parte cento porte di fila (Hyper-V, WSL, Docker): allora si usa un'altra fascia, sempre la
    # stessa e gia' compresa in permetti_rete.ps1. 0 = una qualunque libera: l'iPhone non entra, ma il PC funziona.
    for porta in (*PORTE, *RISERVA, 0):
        for _ in range(20):  # appena chiuso il programma di prima puo' restare occupata per qualche secondo
            s = socket.socket()
            if not WINDOWS:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            presa = False
            try:
                s.bind(("0.0.0.0", porta))
                presa = True
            except OSError as e:
                if getattr(e, "winerror", 0) == 10013:  # messa da parte: aspettare non serve
                    s.close()
                    break
            if porta and _risponde(porta):  # la usa qualcun altro: si passa alla prossima
                s.close()
                break
            if presa:
                porta = s.getsockname()[1]
                scrivi_json(PORTA, porta)
                return s, porta
            s.close()
            time.sleep(1)
    raise SystemExit("Non trovo una porta libera. Riavvia il PC e riprova.")


def _spento_male():
    """Il PC si e' riacceso mentre un lavoro era a meta': forse il driver lo ha fatto spegnere."""
    a_meta = [l for l in leggi_json(ALTRO / "archivio.json", []) if l["stato"] == "in corso"]
    if a_meta and sistema.acceso_da() > a_meta[-1].get("partito", a_meta[-1]["creato"]):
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
    sistema.alla_chiusura(coda.metti_da_parte)
    giro = asyncio.create_task(_ciclo())
    corridore = web.AppRunner(crea_app(porta), access_log=None, shutdown_timeout=1)
    await corridore.setup()
    await web.SockSite(corridore, s).start()
    loop = asyncio.get_running_loop()
    installa.finita = lambda: loop.call_soon_threadsafe(  # un attimo dopo: chi avvisa non ha ancora finito
        lambda: loop.call_later(1, lambda: sistema.non_dormire(installa.attiva(), "installazione")))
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
        fermi = [giro, *coda.in_arrivo.values()]
        for t in fermi:
            t.cancel()
        await asyncio.gather(*fermi, return_exceptions=True)
        await asyncio.to_thread(motore.chiudi)
        await motore.sess.close()
        await corridore.cleanup()


async def _ciclo():
    """I lavori rimasti in fila aspettano il motore: dopo un aggiornamento finirebbero tutti in errore."""
    while not (PROVA or installazione.motore_pronto()) and any(
            l["stato"] == "in coda" and l["tipo"] != "unisci" for l in coda.elenco):  # per unire i video il motore non serve
        await asyncio.sleep(2)
    await coda.ciclo()


async def _accendi():
    try:
        await motore.pronto()
    except (Problema, Exception) as e:
        registra(f"il motore non si e' acceso all'avvio: {e!r}")


def _apri_o_aspetta():
    """Il posto di questa cartella. Se il programma e' gia' aperto mostra la pagina e finisce qui."""
    if posto := prendi_posto():
        return posto
    print("  Il programma è già aperto, oppure si sta chiudendo: un attimo...", flush=True)
    for _ in range(60):
        if porta := gia_aperto():
            print("  È già aperto: apro la pagina.", flush=True)
            webbrowser.open(f"http://127.0.0.1:{porta}/?k={leggi_json(ACCESSO, {}).get('chiave', '')}")
            sys.exit(0)
        time.sleep(1)
        if posto := prendi_posto():
            return posto
    raise SystemExit("  Il programma è aperto ma non risponde: riavvia il PC e riprova.")


if __name__ == "__main__":
    sistema.niente_pausa_con_clic()
    posto = _apri_o_aspetta()  # resta preso finche' il programma e' acceso
    try:
        # Il ciclo predefinito di Windows chiude la porta per sempre se un telefono se ne va mentre si collega,
        # e serve al massimo due video per volta: questo no.
        asyncio.run(principale(), loop_factory=asyncio.SelectorEventLoop)
    except KeyboardInterrupt:
        pass
    sys.exit(uscita["codice"])
