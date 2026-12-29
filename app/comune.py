"""Percorsi, impostazioni e piccoli attrezzi usati da tutto il programma."""
import json
import os
import threading
import time
from pathlib import Path

APP = Path(__file__).resolve().parent
BASE = APP.parent
STRUMENTI = BASE / "strumenti"
MOTORE = BASE / "motore"
COMFY = MOTORE / "ComfyUI"
INGRESSO = MOTORE / "ingresso"
USCITA = MOTORE / "uscita"
LAVORO = MOTORE / "lavoro"
INGRANDITORE = MOTORE / "realesrgan"
MODELLI = BASE / "modelli"
CREAZIONI = BASE / "creazioni"
ALTRO = CREAZIONI / "altro"  # foto caricate, copertine, pezzi intermedi
REGISTRO = MOTORE / "studio.log"
IMPOSTAZIONI = MOTORE / "impostazioni.json"
WINDOWS = os.name == "nt"
ESRGAN = INGRANDITORE / ("realesrgan-ncnn-vulkan.exe" if WINDOWS else "realesrgan-ncnn-vulkan")
PROVA = bool(os.environ.get("STUDIO_PROVA"))  # prove automatiche: nessun modello, immagini finte
CPU = bool(os.environ.get("STUDIO_CPU"))      # senza scheda NVIDIA: solo per i collaudi


class Annullato(Exception):
    """L'utente ha premuto Annulla."""


class Problema(Exception):
    """Errore con un messaggio gia' adatto a chi usa l'app."""


# ---------------------------------------------------------------- tempo

_battito = (0.0, time.monotonic())  # (secondi contati, quando)


def _batti():
    global _battito
    while True:
        time.sleep(1)
        contati, visto = _battito
        ora = time.monotonic()
        _battito = contati + min(ora - visto, 5), ora


def orologio():
    """Secondi passati con il PC sveglio: quello di Windows conta anche le ore in cui il portatile era chiuso."""
    contati, visto = _battito
    return contati + min(time.monotonic() - visto, 5)


threading.Thread(target=_batti, daemon=True).start()


# ---------------------------------------------------------------- registro, file, impostazioni

_penna = threading.Lock()
_scrittore = threading.Lock()


def registra(testo):
    """Annota nel registro che finisce nel «Rapporto per l'assistenza»."""
    with _penna:
        try:
            MOTORE.mkdir(parents=True, exist_ok=True)
            if REGISTRO.exists() and REGISTRO.stat().st_size > 2_000_000:
                REGISTRO.replace(REGISTRO.with_suffix(".vecchio.log"))
            with open(REGISTRO, "a", encoding="utf8", errors="replace") as f:
                f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')}  {testo}\n")
        except OSError:
            pass


def scrivi_json(percorso, dati, copia=False):
    """Scrive tutto o niente: se manca la corrente a meta', resta il file di prima (e con «copia» anche il precedente)."""
    testo = json.dumps(dati, ensure_ascii=False, indent=1)
    with _scrittore:
        percorso.parent.mkdir(parents=True, exist_ok=True)
        temp = percorso.with_name(percorso.name + ".tmp")
        with open(temp, "w", encoding="utf8") as f:
            f.write(testo)
            f.flush()
            os.fsync(f.fileno())
        for prova in range(20):  # su Windows l'antivirus puo' tenerlo aperto per un attimo
            try:
                if copia and percorso.exists():
                    os.replace(percorso, _prima(percorso))
                    copia = False
                return os.replace(temp, percorso)
            except PermissionError:
                if prova == 19:
                    raise
                time.sleep(0.1)


def _prima(percorso):
    return percorso.with_name(percorso.name + ".prima")


def leggi_json(percorso, altrimenti):
    """Il contenuto del file; se manca o e' rovinato prova la copia precedente."""
    for p in (percorso, _prima(percorso)):
        for _ in range(10):  # su Windows l'antivirus puo' tenerlo chiuso per un attimo: non vuol dire che sia rovinato
            try:
                return json.loads(p.read_text(encoding="utf8"))
            except FileNotFoundError:
                break
            except OSError as e:
                problema = e
                time.sleep(0.2)
            except ValueError as e:
                registra(f"{p.name} e' rovinato: {e}")  # senza !r: metterebbe nel registro anche quello che c'e' scritto dentro
                try:
                    p.replace(p.with_name(p.name + ".rotto"))
                except OSError:
                    pass
                break
        else:  # e' buono ma qualcuno lo tiene chiuso: meglio fermarsi che ripartire da vuoto e poi scriverci sopra
            registra(f"non riesco a leggere {p.name}: {problema!r}")
            raise problema
    return altrimenti


def impostazione(nome, valore=None):
    """Legge una scelta salvata, oppure la salva se si passa un valore."""
    tutte = leggi_json(IMPOSTAZIONI, {})
    if valore is not None:
        tutte[nome] = valore
        scrivi_json(IMPOSTAZIONI, tutte)
    return tutte.get(nome)


def ricorda(nome, valore, giorni):
    """Una cosa imparata da un errore. Scade: il problema poteva essere solo di quel giorno."""
    impostazione("imparato_" + nome, {"valore": valore, "fino": time.time() + giorni * 86400})


def ricordo(nome, altrimenti):
    r = impostazione("imparato_" + nome)
    return r["valore"] if isinstance(r, dict) and r.get("fino", 0) > time.time() else altrimenti


def dimentica():
    """«Controlla e ripara» riparte da zero anche con quello che si era imparato dagli errori."""
    tutte = leggi_json(IMPOSTAZIONI, {})
    scrivi_json(IMPOSTAZIONI, {k: v for k, v in tutte.items() if not k.startswith("imparato_")})
