"""Accende il programma vero (con immagini finte al posto dei modelli) e lo usa come farebbe una persona.

    python prove/prova_completa.py CARTELLA_COMFYUI [porta]      (Python con torch e i requisiti di ComfyUI)
"""
import asyncio
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import aiohttp
from PIL import Image

RADICE = Path(__file__).resolve().parent.parent
PORTA = int(sys.argv[2]) if len(sys.argv) > 2 else 7930
URL = f"http://127.0.0.1:{PORTA}"
passati = []


def ok(cosa, vero, extra=""):
    print(("ok   " if vero else "NO   ") + cosa, extra if not vero else "", flush=True)
    passati.append(bool(vero))


def prepara(comfy):
    base = Path(tempfile.mkdtemp(prefix="studio-prova-"))
    shutil.copytree(RADICE / "app", base / "app", ignore=shutil.ignore_patterns("__pycache__"))
    fuori = {".git", "models", "user", "input", "output", "temp"}  # solo quelle in cima: «comfy/ldm/models» serve
    shutil.copytree(comfy, base / "motore" / "ComfyUI",
                    ignore=lambda dove, nomi: fuori & set(nomi) if Path(dove) == comfy else {"__pycache__"} & set(nomi))
    segno = Path(comfy).parent / "componenti.json"
    if segno.exists():  # su Windows il programma guarda qui se il motore e' installato
        shutil.copy(segno, base / "motore")
    return base


def accendi(base):
    ambiente = dict(os.environ, STUDIO_PROVA="1", STUDIO_CPU="1", STUDIO_PORTA=str(PORTA), PYTHONUTF8="1",
                    PYTHONDONTWRITEBYTECODE="1")
    return subprocess.Popen([sys.executable, str(base / "app" / "server.py")], cwd=base, env=ambiente,
                            stdout=open(base / "server.txt", "ab"), stderr=subprocess.STDOUT)


class Cliente:
    def __init__(self, s):
        self.s = s

    async def get(self, p, **k):
        async with self.s.get(URL + p, **k) as r:
            return r.status, r.headers, await r.read()

    async def json(self, p, **k):
        stato, _, corpo = await self.get(p, **k)
        assert stato == 200, (p, stato, corpo[:300])
        return json.loads(corpo)

    async def post(self, p, dati=None, **k):
        async with self.s.post(URL + p, json=dati or {}, **k) as r:
            testo = await r.text()
            return r.status, json.loads(testo) if testo.startswith(("{", "[")) else testo

    async def carica(self, dati, video=False):
        async with self.s.post(URL + "/api/carica" + ("?video=1" if video else ""), data=dati) as r:
            return r.status, await r.json()

    async def crea(self, **d):
        stato, r = await self.post("/api/crea", d)
        assert stato == 200, r
        return r

    async def aspetta(self, id_, secondi=150):
        fine = time.time() + secondi
        while time.time() < fine:
            l = next(x for x in (await self.json("/api/stato"))["lavori"] if x["id"] == id_)
            if l["stato"] in ("fatto", "errore", "annullato"):
                return l
            await asyncio.sleep(0.5)
        raise TimeoutError(id_)


async def attendi_acceso(c):
    for _ in range(120):
        try:
            if (await c.get("/api/ciao"))[0] == 200:
                return
        except aiohttp.ClientError:
            await asyncio.sleep(0.5)
    raise TimeoutError("il programma non parte")


def foto_di_prova(w, h, exif=None):
    im = Image.new("RGB", (w, h), (90, 140, 200))
    im.paste((230, 120, 60), (0, 0, w // 2, h // 2))
    f = io.BytesIO()
    e = Image.Exif()
    if exif:
        e[0x0112] = exif
    im.save(f, "JPEG", exif=e)
    return f.getvalue()


async def prove(base):
    async with aiohttp.ClientSession(cookie_jar=aiohttp.CookieJar(unsafe=True)) as estraneo:
        c = Cliente(estraneo)
        await attendi_acceso(c)
        ok("senza chiave non si vede nulla", (await c.get("/api/stato"))[0] == 401 and (await c.get("/file/a.png"))[0] == 401)
        ok("un sito con un altro nome viene respinto", (await c.get("/", headers={"Host": "cattivo.example"}))[0] == 403)
        ok("PIN sbagliato", (await c.post("/api/entra", {"pin": "1"}))[0] == 403)
        accesso = json.loads((base / "motore" / "accesso.json").read_text())
        ok("PIN giusto", (await c.post("/api/entra", {"pin": " " + accesso["pin"]}))[0] == 200)
        ok("dopo il PIN si entra", (await c.get("/api/stato"))[0] == 200)
    biscotti = aiohttp.CookieJar(unsafe=True)
    async with aiohttp.ClientSession(cookie_jar=biscotti) as s:
        c = Cliente(s)
        stato, testate, _ = await c.get("/?k=" + accesso["chiave"], allow_redirects=False)
        ok("il QR fa entrare senza PIN", stato == 302 and "HttpOnly" in testate["Set-Cookie"])
        ok("pagina", b"Studio Video" in (await c.get("/"))[2])
        o = await c.json("/api/opzioni")
        ok("opzioni", len(o["camera"]) == 24 and len(o["effetti"]) == 24 and o["dal_pc"] and o["pin"] == accesso["pin"])
        pc = await c.json("/api/computer")
        ok("computer", len(pc["pacchetti"]) == 8 and pc["ram"] > 1, pc)

        for d, perche in (({"tipo": "foto", "idea": ""}, "idea vuota"), ({"tipo": "foto", "idea": "gatto", "formato": "x"}, "formato"),
                          ({"tipo": "video", "idea": "gatto", "camera": "boh"}, "camera"), ({"tipo": "boh"}, "tipo"),
                          ({"tipo": "foto", "idea": "una donna nuda"}, "immagini intime"),
                          ({"tipo": "ritocco", "idea": "cielo blu", "foto": "../app/server.py"}, "percorso"),
                          ({"tipo": "unisci", "pezzi": ["a", "b"]}, "unisci"),
                          ({"tipo": "storia", "idea": "x y z", "scene": [{"idea": "una sola"}]}, "storia corta")):
            stato, r = await c.post("/api/crea", d)
            ok("rifiuta: " + perche, stato == 400 and r["errore"], (stato, r))
        ok("rifiuta: corpo non valido", (await c.s.post(URL + "/api/crea", data=b"{{", headers={
            "Content-Type": "application/json"})).status == 400)

        quattro = await c.crea(tipo="foto", idea="un faro sul mare", formato="verticale", quante="4", stile="cinema", luce="tramonto")
        ok("quattro varianti", len(quattro) == 4)
        v = (await c.crea(tipo="video", idea="un faro sul mare in tempesta", camera="avvicina", effetto="", formato="orizzontale"))[0]
        await c.post(f"/api/lavori/{quattro[3]['id']}/annulla")
        f = await c.aspetta(quattro[0]["id"])
        ok("foto", f["stato"] == "fatto" and f["misura"] == [720, 1280] and f["formato"] == "verticale", f)
        ok("nome leggibile", f["file"].startswith("un-faro-sul-mare-"), f["file"])
        v = await c.aspetta(v["id"])
        ok("video", v["stato"] == "fatto" and v["misura"] == [1280, 704] and v["fps"] == 24 and v["durata_video"] == 5.04, v)
        s1, s2 = [(await c.post("/api/stima", {"tipo": "video", "idea": "una prova", "secondi": x}))[1]["secondi"] for x in "35"]
        ok("stima dei tempi", isinstance(s1, int) and isinstance(s2, int) and s1 <= s2, (s1, s2))
        ok("stima di una richiesta a meta'", (await c.post("/api/stima", {"tipo": "storia"}))[0] == 400)
        ok("la variante annullata resta annullata", (await c.aspetta(quattro[3]["id"]))["stato"] == "annullato")
        stato, h, corpo = await c.get("/file/" + v["file"], headers={"Range": "bytes=0-99"})
        ok("video a pezzi (serve all'iPhone)", stato == 206 and len(corpo) == 100 and h["Content-Type"] == "video/mp4", (stato, dict(h)))
        ok("copertina", (await c.get("/file/" + v["miniatura"]))[0] == 200)
        ok("scarica", "attachment" in (await c.get("/file/" + v["file"] + "?scarica"))[1].get("Content-Disposition", ""))
        for nome in ("accesso.json", "..%2f..%2fapp%2fserver.py", "%2e%2e/motore/accesso.json"):
            ok("file proibito " + nome, (await c.get("/file/" + nome))[0] == 404)

        stato, su = await c.carica(foto_di_prova(1600, 1200, exif=6))
        ok("foto dell'iPhone raddrizzata", stato == 200 and su["misura"] == [1200, 1600] and su["formato"] == "quadrato" or
           su["formato"] == "verticale", su)
        ok("file che non e' una foto", (await c.carica(b"ciao"))[0] == 400)
        rit = await c.aspetta((await c.crea(tipo="ritocco", idea="metti un cappello", foto=su["foto"], altre=[f["file"]]))[0]["id"])
        ok("modifica foto", rit["stato"] == "fatto" and rit["misura"][0] % 16 == 0 and rit["misura"][0] < rit["misura"][1], rit)
        da_foto = (await c.crea(tipo="video", idea="", foto=su["foto"], formato="verticale", secondi="3",
                                suono="mare", quattrok=True))[0]
        cop = (await c.crea(tipo="copione", idea="un drago difende il tesoro", quante="3"))[0]
        da_foto = await c.aspetta(da_foto["id"])
        ok("video da foto con suono e 4K", da_foto["stato"] == "fatto" and da_foto["misura"] == [2160, 3840] and
           da_foto["audio"] and da_foto["durata_video"] == 3.04 and da_foto["in4k"], da_foto)
        intero = (await c.crea(tipo="video", idea="si gira", foto=su["foto"], formato="orizzontale", intera=True, secondi="3"))[0]
        ok("il formato e' quello della foto", intero["formato"] == "verticale", intero)
        intero = await c.aspetta(intero["id"])
        ok("video con la forma della foto", intero["stato"] == "fatto" and intero["misura"] == [832, 1088], intero)
        cop = await c.aspetta(cop["id"])
        ok("copione", len(cop.get("scene", [])) == 3, cop)
        sto = (await c.crea(tipo="storia", idea="il drago", scene=[{"idea": x, "camera": "avvicina"} for x in cop["scene"]],
                            secondi="3", stesso=True, dissolvenza=True))[0]
        sto = await c.aspetta(sto["id"])
        ok("storia", sto["stato"] == "fatto" and abs(sto["durata_video"] - (73 * 3 / 24 - 0.8)) < 0.1, sto)
        ok("clip di passaggio cancellate", not list((base / "creazioni" / "altro").glob("*-clip.mp4")))
        lun = (await c.post(f"/api/lavori/{v['id']}/allunga", {"secondi": "3", "camera": "destra"}))[1][0]
        suo = (await c.post(f"/api/lavori/{v['id']}/suono", {"suono": "musica_epica"}))[1][0]
        k4 = (await c.post(f"/api/lavori/{f['id']}/4k"))[1][0]
        uni = (await c.crea(tipo="unisci", pezzi=[v["id"], sto["id"]], dissolvenza=True))[0]
        lun = await c.aspetta(lun["id"])
        ok("allunga", lun["stato"] == "fatto" and lun["durata_video"] == round((121 + 73 - 9) / 24, 2), lun)
        suo = await c.aspetta(suo["id"])
        ok("suono", suo["stato"] == "fatto" and suo["audio"] and suo["durata_video"] == 5.04, suo)
        k4 = await c.aspetta(k4["id"])
        ok("foto in 4K", k4["stato"] == "fatto" and k4["misura"] == [2160, 3840], k4)
        ok("4K due volte", (await c.post(f"/api/lavori/{k4['id']}/4k"))[0] == 400)
        uni = await c.aspetta(uni["id"])
        ok("unisci", uni["stato"] == "fatto" and abs(uni["durata_video"] - (5.04 + sto["durata_video"] - 0.4)) < 0.1, uni)
        stato, imp = await c.carica((base / "creazioni" / suo["file"]).read_bytes(), video=True)
        ok("video ricevuto subito", stato == 200 and imp["tipo"] == "importato" and imp["stato"] in ("arrivo", "fatto"), imp)
        imp = await c.aspetta(imp["id"])
        ok("video caricato dal telefono", imp["stato"] == "fatto" and imp["audio"] and imp["durata_video"] == 5.04, imp)
        ok("suoni automatici di un video sconosciuto", (await c.post(f"/api/lavori/{imp['id']}/suono", {"suono": "auto"}))[0] == 400)
        stato, rotto = await c.carica(b"non sono un video", video=True)
        rotto = await c.aspetta(rotto["id"])
        ok("video rovinato", rotto["stato"] == "errore" and rotto["errore"], rotto)
        ok("un video rovinato non si riprova", (await c.post(f"/api/lavori/{rotto['id']}/riprova"))[0] == 400)
        ok("cuore", (await c.post(f"/api/lavori/{v['id']}/cuore"))[0] == 200)
        nuovo = (await c.post(f"/api/lavori/{f['id']}/rifai"))[1][0]
        ok("rifai", (await c.aspetta(nuovo["id"]))["stato"] == "fatto")
        ok("elimina", (await c.post(f"/api/lavori/{nuovo['id']}/elimina"))[0] == 200)
        ok("eliminato davvero", (await c.post(f"/api/lavori/{nuovo['id']}/cuore"))[0] == 400)
        rapporto = (await c.get("/api/rapporto"))[2].decode()
        ok("rapporto senza dati personali", accesso["pin"] not in rapporto and accesso["chiave"] not in rapporto and
           "faro" not in rapporto and str(base) not in rapporto and "STUDIO VIDEO" in rapporto,
           [r for r in rapporto.splitlines() if accesso["pin"] in r or "faro" in r or str(base) in r][:5])

        # si annulla mentre lavora, poi si spegne di colpo e si riaccende
        a = (await c.crea(tipo="video", idea="una barca a vela"))[0]
        for _ in range(100):
            st = await c.json("/api/stato")
            if st["attivo"] and st["attivo"]["id"] == a["id"]:
                break
            await asyncio.sleep(0.1)
        ok("la pagina sa quando il programma riparte", isinstance(st["avvio"], int))
        await c.post(f"/api/lavori/{a['id']}/annulla")
        ok("annulla in corsa", (await c.aspetta(a["id"], 40))["stato"] == "annullato")
        b = (await c.crea(tipo="storia", idea="tre barche", scene=[{"idea": "una barca"}, {"idea": "due barche"}, {"idea": "tre barche"}],
                          secondi="3"))[0]
        for _ in range(200):
            st = await c.json("/api/stato")
            if st["attivo"] and len(st["attivo"].get("clip", [])) >= 1:
                break
            await asyncio.sleep(0.1)
        return b["id"]


async def dopo_il_riavvio(id_):
    accesso = json.loads((base / "motore" / "accesso.json").read_text())
    async with aiohttp.ClientSession(cookie_jar=aiohttp.CookieJar(unsafe=True)) as s:
        c = Cliente(s)
        await attendi_acceso(c)
        await c.get("/?k=" + accesso["chiave"])
        l = await c.aspetta(id_)
        ok("dopo uno spegnimento di colpo la storia riprende e finisce", l["stato"] == "fatto" and
           abs(l["durata_video"] - 73 * 3 / 24) < 0.05, l)
        r = subprocess.run([sys.executable, str(base / "app" / "server.py")], cwd=base, capture_output=True, text=True, timeout=60,
                           env=dict(os.environ, STUDIO_PORTA=str(PORTA), BROWSER="true"))
        ok("aperto due volte: usa quello gia' acceso", r.returncode == 0 and "già aperto" in r.stdout, r.stdout + r.stderr)
        await c.post("/api/spegni")


if __name__ == "__main__":
    base = prepara(Path(sys.argv[1]))
    print("cartella di prova:", base)
    proc = accendi(base)
    try:
        meta = asyncio.run(prove(base))
        proc.kill()
        proc.wait()
        if os.name != "nt":  # su Windows il motore si chiude insieme al programma
            subprocess.run(["pkill", "-f", str(base / "motore" / "ComfyUI" / "main.py")])
        proc = accendi(base)
        asyncio.run(dopo_il_riavvio(meta))
        ok("si spegne da solo", proc.wait(30) == 0)
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(20)
        testo = (base / "server.txt").read_text(errors="replace")
        errori = re.findall(r"^Traceback[\s\S]*?^\w.*$", testo, re.M)
        ok("nessun errore nel programma", not errori, "\n".join(errori[:3]))
        if all(passati) and "--tieni" not in sys.argv:
            shutil.rmtree(base, ignore_errors=True)
    print(f"{sum(passati)} su {len(passati)}")
    sys.exit(not all(passati))
