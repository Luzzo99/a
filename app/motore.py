"""Avvia ComfyUI senza finestra, gli manda le ricette e ne segue l'avanzamento."""
import asyncio
import json
import re
import socket
import struct
import subprocess
import sys
import time
import uuid

import aiohttp

import sistema
from comune import COMFY, CPU, INGRESSO, MODELLI, MOTORE, USCITA, Annullato, Problema, registra

MEMORIA = re.compile(r"out of memory|OutOfMemory|Allocation on device|not enough memory|paging file|"
                     r"file di paging|DefaultCPUAllocator|os error 1455", re.I)
SILENZIO = 1800  # secondi senza nessuna notizia prima di considerare il motore bloccato


class PocaMemoria(Problema):
    """La scheda (o il PC) non ha retto: chi chiama puo' riprovare piu' in piccolo."""


class Caduto(Problema):
    """Il motore si e' chiuso da solo."""


def porta_libera():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def immagine_da_messaggio(dati):
    """I messaggi binari contengono l'anteprima: 4 byte di tipo, poi intestazione, poi il JPEG."""
    if len(dati) < 8:
        return None
    tipo, secondo = struct.unpack(">II", dati[:8])
    if tipo == 1:
        return bytes(dati[8:])
    if tipo == 4:
        return bytes(dati[8 + secondo:])
    return None


class Motore:
    def __init__(self, opzioni=()):
        self.opzioni = list(opzioni) + (["--cpu"] if CPU else [])
        self.proc = self.url = self.sess = self.log = None
        self.si_accende = False
        self.serratura = asyncio.Lock()

    def acceso(self):
        return self.proc is not None and self.proc.poll() is None

    def avvia(self):
        self.chiudi()
        porta = porta_libera()
        self.url = f"http://127.0.0.1:{porta}/api"
        for c in (INGRESSO, USCITA, MODELLI):
            c.mkdir(parents=True, exist_ok=True)
        vuota = MOTORE / "vuota"  # la pagina di ComfyUI non serve: cosi' si scarica quasi 1 GB in meno
        vuota.mkdir(exist_ok=True)
        cmd = [sys.executable, "-s", str(COMFY / "main.py"), "--listen", "127.0.0.1", "--port", str(porta),
               "--front-end-root", str(vuota),
               "--disable-auto-launch", "--offline", "--disable-all-custom-nodes", "--disable-metadata",
               "--disable-product-tips", "--preview-method", "latent2rgb", "--preview-size", "512",
               "--models-directory", str(MODELLI), "--input-directory", str(INGRESSO),
               "--output-directory", str(USCITA), *self.opzioni]
        registro = MOTORE / "motore.log"
        if registro.exists():
            registro.replace(MOTORE / "motore-precedente.log")
        self.log = open(registro, "w", encoding="utf8", errors="replace")
        self.proc = subprocess.Popen(cmd, cwd=COMFY, stdout=self.log, stderr=subprocess.STDOUT,
                                     stdin=subprocess.DEVNULL, env=sistema.ambiente_motore(),
                                     creationflags=sistema.SENZA_FINESTRA)
        sistema.lega_al_programma(self.proc)
        registra(f"motore avviato: {' '.join(cmd[4:])}")

    async def pronto(self, annullato=lambda: False):
        """Accende il motore se serve e aspetta che risponda. Uno alla volta: due accensioni si chiuderebbero a vicenda."""
        while self.serratura.locked():
            if annullato():
                raise Annullato
            await asyncio.sleep(0.2)
        async with self.serratura:
            return await self._accendi(annullato)

    async def _accendi(self, annullato):
        if not self.acceso():
            await asyncio.to_thread(self.avvia)
        self.si_accende = True
        try:
            for _ in range(1200):  # la prima volta l'antivirus controlla ogni file: possono volerci minuti
                if annullato():
                    raise Annullato
                if not self.acceso():
                    raise self._perche_caduto(partenza=True)
                try:
                    async with self.sess.get(self.url + "/system_stats") as r:
                        if r.status == 200:
                            return await r.json()
                except aiohttp.ClientError:
                    pass
                await asyncio.sleep(0.5)
        finally:
            self.si_accende = False
        raise Problema("Il motore ci mette troppo a partire. Riavvia il PC e riprova.")

    async def esegui(self, grafo, avanza=lambda nodo, quota: None, anteprima=lambda jpeg: None,
                     annullato=lambda: False):
        """Esegue una ricetta e restituisce quello che hanno prodotto i nodi finali, per nome di nodo."""
        await self.pronto(annullato)
        cid = uuid.uuid4().hex
        if "salva" in grafo:  # nome sempre nuovo: altrimenti una ricetta ripetuta indica un file gia' spostato
            grafo["salva"]["inputs"]["filename_prefix"] = "s" + cid[:10]
        try:
            async with self.sess.ws_connect(f"{self.url[:-4]}/ws?clientId={cid}", max_msg_size=0,
                                            heartbeat=None) as ws:
                return await self._segui(ws, cid, grafo, avanza, anteprima, annullato)
        except (aiohttp.ClientError, ConnectionError) as e:
            await asyncio.sleep(1)
            if not self.acceso():
                raise self._perche_caduto() from e
            raise Problema("Ho perso il contatto con il motore. Riprova.") from e

    async def _segui(self, ws, cid, grafo, avanza, anteprima, annullato):
        async with self.sess.post(self.url + "/prompt", json={"prompt": grafo, "client_id": cid}) as r:
            risposta = await r.json()
            if r.status != 200:
                registra("ricetta rifiutata: " + json.dumps(risposta)[:3000])
                raise Problema("Il motore ha rifiutato la richiesta. Forse manca un modello: "
                               "controlla in Impostazioni.")
        pid = risposta["prompt_id"]
        ultima = time.monotonic()
        while True:
            if annullato():
                await self.ferma(pid)
                await self._aspetta_fermo(pid)
                raise Annullato
            if not self.acceso():
                raise self._perche_caduto()
            finito = False
            try:
                m = await ws.receive(timeout=1)
            except asyncio.TimeoutError:
                finito = True  # nessuna notizia: si controlla nella storia
                if time.monotonic() - ultima > SILENZIO:
                    registra("il motore e' bloccato: lo chiudo")
                    await asyncio.to_thread(self.chiudi)
                    raise Caduto("Il motore si è bloccato.")
            else:
                ultima = time.monotonic()
                if m.type == aiohttp.WSMsgType.BINARY:
                    if (jpeg := immagine_da_messaggio(m.data)) is not None:
                        anteprima(jpeg)
                    continue
                if m.type != aiohttp.WSMsgType.TEXT:
                    raise ConnectionError("motore scollegato")
                d = json.loads(m.data)
                tipo, dati = d.get("type"), d.get("data") or {}
                if tipo == "progress" and dati.get("max"):
                    avanza(dati.get("node"), dati["value"] / dati["max"])
                elif tipo == "executing" and dati.get("node"):
                    avanza(dati["node"], 0)
                elif tipo in ("execution_success", "execution_error", "execution_interrupted"):
                    finito = dati.get("prompt_id", pid) == pid
            if not finito:
                continue
            async with self.sess.get(f"{self.url}/history/{pid}") as r:
                storia = (await r.json()).get(pid)
            if storia:
                return self._esito(storia)

    def _esito(self, storia):
        stato = storia.get("status") or {}
        if stato.get("status_str") == "error":
            for nome, dati in stato.get("messages", []):
                if nome == "execution_interrupted":
                    raise Annullato
                if nome == "execution_error":
                    testo = f"{dati.get('exception_type')}: {dati.get('exception_message')}"
                    registra(f"errore del motore nel nodo {dati.get('node_id')} ({dati.get('node_type')}): {testo}\n"
                             + "".join(dati.get("traceback") or [])[-3000:])
                    if MEMORIA.search(testo):
                        raise PocaMemoria("La memoria della scheda non è bastata.")
            raise Problema("Il motore ha dato un errore. Riprova; se succede ancora, apri Impostazioni e "
                           "tocca «Rapporto per l'assistenza».")
        return storia.get("outputs") or {}

    def _perche_caduto(self, partenza=False):
        coda = ""
        try:
            coda = (MOTORE / "motore.log").read_text(encoding="utf8", errors="replace")[-6000:]
        except OSError:
            pass
        registra("il motore si e' chiuso da solo; ultime righe:\n" + coda[-2500:])
        if MEMORIA.search(coda):
            return PocaMemoria("La memoria del PC non è bastata.")
        if partenza:
            return Problema("Il motore non parte. Apri Impostazioni e tocca «Controlla e ripara»; se non basta, usa "
                            "«Rapporto per l'assistenza».")
        return Caduto("Il motore si è chiuso da solo.")

    async def ferma(self, pid):
        for percorso, corpo in (("/queue", {"delete": [pid]}), ("/interrupt", {"prompt_id": pid})):
            try:
                async with self.sess.post(self.url + percorso, json=corpo):
                    pass
            except aiohttp.ClientError:
                pass

    async def _aspetta_fermo(self, pid):
        """Il motore si ferma solo tra un passaggio e l'altro: se ci mette troppo lo si chiude e basta."""
        for _ in range(60):
            try:
                async with self.sess.get(self.url + "/queue") as r:
                    if not (await r.json()).get("queue_running"):
                        return
            except aiohttp.ClientError:
                return
            await asyncio.sleep(0.5)
        registra("il motore non si ferma: lo chiudo")
        await asyncio.to_thread(self.chiudi)

    async def libera(self):
        """Svuota la memoria della scheda: serve prima di usarla con un altro programma."""
        if not self.acceso():
            return
        try:
            async with self.sess.post(self.url + "/free", json={"unload_models": True, "free_memory": True}):
                pass
            await asyncio.sleep(2)
        except aiohttp.ClientError:
            pass

    def chiudi(self):
        if self.acceso():
            self.proc.terminate()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
        if self.log:
            self.log.close()
        self.proc = self.log = None


def file_prodotto(uscite, nodo):
    """Percorso del primo file salvato da un nodo."""
    for elenco in (uscite.get(nodo) or {}).values():
        for f in elenco if isinstance(elenco, list) else []:
            if isinstance(f, dict) and f.get("filename"):
                return USCITA / f.get("subfolder", "") / f["filename"]
    raise Problema("Il motore ha finito senza creare nulla. Riprova.")


def testo_prodotto(uscite, nodo):
    valori = (uscite.get(nodo) or {}).get("text") or []
    return "".join(str(v) for v in valori).strip()
