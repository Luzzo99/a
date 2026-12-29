"""Scarica e installa quello che serve, con pausa, ripresa e riparazione. Lavora in un thread a parte."""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from contextlib import suppress
from pathlib import Path

import catalogo
import sistema
from comune import APP, BASE, COMFY, CPU, ESRGAN, INGRANDITORE, MODELLI, MOTORE, PROVA, STRUMENTI, WINDOWS, Problema, \
    leggi_json, registra, scrivi_json
from scarico import ErroreScarico, Fermato, impronta_di, raggiungibile, scarica

SEGNO = MOTORE / "componenti.json"  # dice quali versioni sono gia' installate
SCELTE = MOTORE / "pacchetti.json"
ESRGAN_BYTE, ESRGAN_SHA = 45474481, "abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d"
COPIA = MOTORE / "temp" / "uv"  # dove uv prepara i pezzi del motore: sta sullo stesso disco, cosi' non occupano il doppio
MARGINE_GB = 15  # spazio da lasciare libero: Windows ne ha bisogno per la memoria virtuale


def versione_componenti():
    testo = (APP / "requisiti-motore.txt").read_text() + str(catalogo.RUOTE)
    return hashlib.sha256(testo.encode()).hexdigest()[:16]


def _segno():
    return leggi_json(SEGNO, {})


def python_pronto():
    return PROVA or not WINDOWS or _segno().get("python") == versione_componenti()


def comfy_pronto():
    return (COMFY / "main.py").exists() and (not WINDOWS or _segno().get("comfy") == catalogo.COMFY_VERSIONE)


def motore_pronto():
    return python_pronto() and comfy_pronto()


def pronto_per(id_):
    """Si puo' gia' usare questa funzione? (le immagini sono pronte prima dei video)"""
    return PROVA or (motore_pronto() and catalogo.installato(id_))


def completo():
    return motore_pronto() and all(pronto_per(p["id"]) for p in catalogo.PACCHETTI if p.get("serve"))


class Installazione:
    def __init__(self):
        self.thread = None
        self.alt = threading.Event()
        self.scelti = leggi_json(SCELTE, [])
        self.stato = {"fase": "", "fatti": 0, "totale": 0, "velocita": 0, "avviso": "", "errore": ""}
        self.finita = lambda: None  # chiamata quando qualcosa di nuovo e' pronto
        self.a_fondo = False        # dopo «Controlla e ripara» non ci si fida di niente
        self.riparando = threading.Lock()

    def attiva(self):
        return self.thread is not None and self.thread.is_alive()

    def scegli(self, ids):
        obbligatori = [p["id"] for p in catalogo.PACCHETTI if p.get("serve")]
        self.scelti = [p["id"] for p in catalogo.PACCHETTI if p["id"] in {*obbligatori, *ids}]
        scrivi_json(SCELTE, self.scelti)

    def avvia(self):
        if self.attiva():
            return
        self.alt.clear()
        self.stato.update(errore="", avviso="")
        self.thread = threading.Thread(target=self._gira, daemon=True)
        self.thread.start()

    def pausa(self):
        self.alt.set()

    def da_riprendere(self):
        """C'e' un'installazione lasciata a meta'?"""
        return bool(self.scelti) and not self.stato["errore"] and bool(
            not motore_pronto() or catalogo.mancanti(self.scelti))

    def da_scaricare(self, ids):
        """Quanti byte mancano per questi pacchetti, contando i pezzi gia' presi."""
        tot = 0
        for f in catalogo.mancanti(ids):
            p = catalogo.percorso(f)
            parziale = p.with_name(p.name + ".parziale")
            tot += f.byte - (parziale.stat().st_size if parziale.exists() else 0)
        return tot

    # ------------------------------------------------------------ passaggi

    def _gira(self):
        try:
            if self.a_fondo:
                self._ricontrolla()
            self._controlla_pc()
            if not python_pronto():
                self._installa_python()
            if not comfy_pronto():
                self._installa_comfy()
            if not ESRGAN.exists() and WINDOWS:
                self._installa_ingranditore()
            self.finita()
            self._scarica_modelli()
            self.stato.update(fase="", avviso="")
            self.a_fondo = False
            registra("installazione completa: " + ", ".join(self.scelti))
        except Fermato:
            self.stato.update(fase="", avviso="")
        except (ErroreScarico, Problema) as e:
            registra(f"installazione ferma: {e}")
            self.stato.update(fase="", errore=str(e))
        except Exception as e:
            registra(f"installazione, errore imprevisto: {e!r}\n{sistema.traccia()}")
            testo = "Il disco è pieno. Libera spazio e riprova." if getattr(e, "errno", 0) == 28 else \
                "Qualcosa non ha funzionato. Tocca «Riprova»: si riparte da dove eri arrivato."
            self.stato.update(fase="", errore=testo)
        self.finita()

    def _fase(self, testo, fatti=0, totale=0):
        self.stato.update(fase=testo, fatti=fatti, totale=totale, velocita=0, avviso="")
        self._campioni = [(time.monotonic(), fatti)]

    def _progresso(self, fatti):
        ora = time.monotonic()
        self.stato["fatti"], self.stato["avviso"] = fatti, ""
        self._campioni = [c for c in self._campioni if ora - c[0] < 20] + [(ora, fatti)]
        t0, f0 = self._campioni[0]
        if ora - t0 > 2:
            self.stato["velocita"] = round((fatti - f0) / (ora - t0))

    def _controlla_pc(self):
        self._fase("Controllo il computer")
        if WINDOWS and not CPU:
            s = sistema.scheda()
            if not s and not sistema.cuda_del_driver():
                raise Problema(sistema.SENZA_SCHEDA)
            if sistema.driver_vecchio(s):
                raise Problema(sistema.DRIVER_VECCHIO)
        self._controlla_disco(motore_gb())

    def _controlla_disco(self, motore):
        """motore: i GB che servono ancora per installarlo."""
        modelli = self.da_scaricare(self.scelti) / 1e9
        # Riparando niente margine: i modelli rovinati c'erano gia', e a quel punto il motore e' smontato.
        serve = modelli + motore + (MARGINE_GB if modelli and not self.a_fondo else 0)
        libero = sistema.disco_libero_gb(BASE)
        if libero < serve and not PROVA:
            raise Problema(f"Sul disco servono circa {serve:.0f} GB liberi e ce ne sono {libero:.0f}. Libera spazio "
                           + ("oppure scegli meno pacchetti, poi riprova." if modelli else "e riprova."))

    def _comando(self, args, errore):
        """Lancia un comando lungo; il testo finisce nel registro."""
        with open(MOTORE / "installazione.log", "a", encoding="utf8", errors="replace") as log:
            log.write("\n> " + " ".join(map(str, args)) + "\n")
            log.flush()
            proc = subprocess.Popen([str(a) for a in args], stdout=log, stderr=subprocess.STDOUT, cwd=BASE,
                                    stdin=subprocess.DEVNULL, creationflags=sistema.SENZA_FINESTRA,
                                    env=dict(os.environ, PYTHONUTF8="1"))
            sistema.lega_al_programma(proc)
            while proc.poll() is None:
                if self.alt.is_set():
                    proc.kill()
                    proc.wait()
                    raise Fermato
                time.sleep(0.3)
        if proc.returncode:
            suo = (MOTORE / "installazione.log").read_text(encoding="utf8", errors="replace").rsplit("\n> ", 1)[-1]
            pieno = re.search(r"os error (?:28|112)\b|No space left", suo)
            raise Problema("Il disco è pieno. Libera spazio e riprova." if pieno else errore)

    def _pip(self, *args):
        if not (STRUMENTI / "uv.exe").exists():  # a volte lo toglie l'antivirus
            self._comando(sistema.powershell(APP / "prepara.ps1"),
                          "L'antivirus blocca un componente. Riavvia il PC e tocca «Riprova».")
        self._comando([STRUMENTI / "uv.exe", "pip", "install", "--python", sys.executable, *args],
                      "Un componente non si è installato: spesso è la connessione o l'antivirus. Tocca «Riprova».")

    def _installa_python(self):
        ruote = []
        totale, prima = sum(r[2] for r in catalogo.RUOTE), 0
        self._fase("Scarico il motore", 0, totale)
        for url, nome, byte, sha in catalogo.RUOTE:
            p = MOTORE / "temp" / nome
            if not (p.exists() and p.stat().st_size == byte):
                scarica(url, p, byte, sha, lambda f, _, base=prima: self._progresso(base + f), self.alt.is_set, self._avviso)
            ruote.append(p)
            prima += byte
        self._fase("Installo il motore (qualche minuto, è normale)")
        try:
            self._pip("--cache-dir", COPIA, "-r", APP / "requisiti-motore.txt", *ruote, *self._da_rifare())
        except Problema:
            for p, (_, _, _, sha) in zip(ruote, catalogo.RUOTE):  # se era rovinato, «Riprova» lo scarica di nuovo
                if impronta_di(p).hexdigest() != sha:
                    p.unlink()
            raise
        self._copia_runtime()
        self._fase("Provo la scheda video")
        try:
            self._comando([sys.executable, "-c", (
                "import torch, torchvision; assert torch.version.cuda == %r, torch.version.cuda; "
                "assert torch.cuda.is_available(), 'CUDA non disponibile'; x = torch.ones(1000, 1000, device='cuda'); "
                "assert float((x @ x)[0, 0]) == 1000; print(torch.cuda.get_device_name(0))") % catalogo.CUDA if not CPU else
                "import torch, torchvision; print(torch.ones(9, 9) @ torch.ones(9, 9))"],
                "Il motore è installato ma non riesce a usare la scheda video. Se è un portatile attacca la corrente, "
                "riavvia il PC e tocca «Riprova». Se non basta, apri Impostazioni e guarda «Il tuo PC».")
        finally:  # un pezzo tolto dall'antivirus manca anche nella copia: «Riprova» deve prenderlo di nuovo
            shutil.rmtree(COPIA, ignore_errors=True)
        for p in ruote:
            p.unlink(missing_ok=True)
        scrivi_json(SEGNO, _segno() | {"python": versione_componenti()})

    @staticmethod
    def _da_rifare():
        """Reinstalla tutto il motore, tranne i pezzi che il programma sta usando in questo momento.

        Serve sempre: se l'altra volta ci si e' fermati a meta' copia, uv crede che il pezzo rimasto incompleto sia a posto.
        """
        nomi = lambda f: {r.split("==")[0] for r in (APP / f).read_text().split()}
        rifare = sorted(nomi("requisiti-motore.txt") - nomi("requisiti-base.txt"))
        return [f"--reinstall-package={n}" for n in (*rifare, "torch", "torchvision")]

    @staticmethod
    def _copia_runtime():
        """I file di Visual C++ vanno accanto a python.exe: cosi' PyTorch li trova su qualunque PC."""
        base = Path(sys.base_prefix)
        for f in (Path(sys.prefix) / "Scripts").glob("*140*.dll"):
            if not (base / f.name).exists():
                shutil.copy(f, base / f.name)

    def _avviso(self, testo):
        self.stato["avviso"] = testo

    def _estrai(self, url, nome, byte=None, sha=None):
        """Scarica uno ZIP e lo apre in una cartella provvisoria."""
        temp = MOTORE / "temp"
        archivio, aperto = temp / nome, temp / (nome + ".aperto")
        shutil.rmtree(aperto, ignore_errors=True)
        archivio.unlink(missing_ok=True)
        scarica(url, archivio, byte, sha, lambda f, t: self._progresso(f), self.alt.is_set, self._avviso)
        with zipfile.ZipFile(archivio) as z:
            z.extractall(aperto)
        archivio.unlink()
        return aperto

    def _installa_comfy(self):
        self._fase("Scarico il motore (seconda parte)")
        aperto = self._estrai(catalogo.COMFY_ZIP, "comfy.zip")
        nuova = next(p for p in aperto.iterdir() if p.is_dir())
        shutil.rmtree(COMFY, ignore_errors=True)
        shutil.move(nuova, COMFY)
        shutil.rmtree(aperto, ignore_errors=True)
        scrivi_json(SEGNO, _segno() | {"comfy": catalogo.COMFY_VERSIONE})

    def _installa_ingranditore(self):
        self._fase("Scarico l'ingranditore 4K", 0, ESRGAN_BYTE)
        aperto = self._estrai(catalogo.ESRGAN_ZIP, "esrgan.zip", ESRGAN_BYTE, ESRGAN_SHA)
        shutil.rmtree(INGRANDITORE, ignore_errors=True)
        shutil.move(aperto, INGRANDITORE)

    def _scarica_modelli(self):
        elenco = catalogo.mancanti(self.scelti)
        totale = self.da_scaricare(self.scelti)
        self._fase("Scarico i modelli", 0, totale)
        prima = 0
        for f in elenco:
            dest = catalogo.percorso(f)
            parziale = dest.with_name(dest.name + ".parziale")
            gia = parziale.stat().st_size if parziale.exists() else 0
            suo = next(p for p in catalogo.PACCHETTI if p["id"] in self.scelti and f in [catalogo.FILE[n] for n in p["file"]])
            self.stato["fase"] = f"Scarico «{suo['nome']}»"
            for i, url in enumerate(catalogo.indirizzi(f)):
                try:
                    scarica(url, dest, f.byte, f.sha256, lambda fatti, _: self._progresso(prima + max(0, fatti - gia)),
                            self.alt.is_set, self._avviso)
                    break
                except ErroreScarico as e:
                    if i or "disponibile" not in str(e):
                        raise
            prima += f.byte - gia
            self.finita()

    # ------------------------------------------------------------ manutenzione

    def ripara(self):
        """Ricontrolla tutto: quello che manca o e' rovinato viene scaricato di nuovo."""
        # Il motore si smonta e si scarica di nuovo: senza scheda, driver, internet o spazio il programma resterebbe fermo.
        s = sistema.scheda()
        if WINDOWS and not CPU and (not s or sistema.driver_vecchio(s)):
            raise Problema(sistema.DRIVER_VECCHIO if s else sistema.SENZA_SCHEDA)
        if not raggiungibile(catalogo.RUOTE[0][0]):
            raise Problema("Per riparare serve internet: controlla la connessione e riprova.")
        self._controlla_disco(motore_gb(da_capo=True))
        if not self.riparando.acquire(blocking=False):  # chiesto due volte insieme, dal PC e dall'iPhone
            return
        try:
            self.pausa()
            if self.attiva():  # si ricomincia da capo solo quando quella in corso si e' fermata
                self.thread.join()
            SEGNO.unlink(missing_ok=True)
            for f in (MOTORE / "temp").glob("*"):
                f.unlink() if f.is_file() else shutil.rmtree(f, ignore_errors=True)
            self.a_fondo = True
            self.avvia()
        finally:
            self.riparando.release()

    def _ricontrolla(self):
        """Rilegge ogni modello: un file puo' avere la misura giusta e il contenuto sbagliato."""
        presenti = [f for f in catalogo.FILE.values() if catalogo.percorso(f).exists()]
        self._fase("Controllo i file (qualche minuto)", 0, sum(f.byte for f in presenti))
        letti = 0

        def avanza(n):
            nonlocal letti
            letti += n
            self._progresso(letti)
        for f in presenti:
            p = catalogo.percorso(f)
            if p.stat().st_size != f.byte or impronta_di(p, self.alt.is_set, avanza).hexdigest() != f.sha256:
                registra(f"{f.nome} e' rovinato: si riscarica")
                p.unlink()

    def togli(self, id_):
        """Libera spazio togliendo un pacchetto facoltativo (e quelli che dipendono da lui)."""
        for p in catalogo.PACCHETTI:
            if p.get("vuole") == id_:
                self.togli(p["id"])
        for f in catalogo.solo_suoi(id_):
            p = catalogo.percorso(f)
            p.unlink(missing_ok=True)
            p.with_name(p.name + ".parziale").unlink(missing_ok=True)
        self.scelti = [x for x in self.scelti if x != id_]
        scrivi_json(SCELTE, self.scelti)
        self.stato["errore"] = ""  # poteva essere proprio lui che non ci stava

    def pubblico(self):
        s = dict(self.stato, attiva=self.attiva(), completo=completo(), da_riprendere=self.da_riprendere(),
                 scelti=self.scelti)
        if s["velocita"] and s["totale"]:
            s["restano"] = round((s["totale"] - s["fatti"]) / s["velocita"])
        return s


def motore_gb(da_capo=False):
    """Lo spazio che serve ancora per il motore: quello che e' gia' in «temp» non si conta un'altra volta."""
    if python_pronto() and not da_capo:
        return 0
    presi = 0
    for cartella, _, nomi in os.walk(MOTORE / "temp"):
        for n in nomi:
            with suppress(OSError):  # se si sta installando i file vanno e vengono
                presi += os.path.getsize(os.path.join(cartella, n))
    return max(0, catalogo.COMPONENTI_GB - presi / 1e9)


def elenco_pacchetti(pc):
    """I pacchetti con peso, stato e motivo per cui questo PC eventualmente non va bene."""
    fuori, comuni = [], {n for p in catalogo.PACCHETTI if p.get("serve") for n in p["file"]}  # questi ci sono sempre
    for p in catalogo.PACCHETTI:
        nomi = p["file"]
        if p.get("vuole"):
            nomi = [*catalogo.PER_ID[p["vuole"]]["file"], *nomi]
        manca = sum(f.byte for f in {catalogo.FILE[n] for n in nomi} if not catalogo.presente(f))
        proprio = sum(catalogo.FILE[n].byte for n in p["file"] if p.get("serve") or n not in comuni)
        fuori.append({k: p.get(k) for k in ("id", "nome", "info", "serve", "consigliato", "vuole")} | {
            "gb": round(proprio / 1e9, 1), "manca": round(manca / 1e9, 1), "installato": catalogo.installato(p["id"]),
            "no": catalogo.adatto(p, pc)})
    return fuori


def spazio_modelli():
    return round(sum(f.stat().st_size for f in MODELLI.rglob("*") if f.is_file()) / 1e9, 1) if MODELLI.exists() else 0


if __name__ == "__main__":  # python installazione.py: solo il controllo, utile all'assistenza
    print(json.dumps(elenco_pacchetti(sistema.riassunto(BASE)), ensure_ascii=False, indent=1))
