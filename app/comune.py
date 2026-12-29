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


_penna = threading.Lock()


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


def scrivi_json(percorso, dati):
    """Scrive tutto o niente: se manca la corrente a meta', resta il file di prima."""
    percorso.parent.mkdir(parents=True, exist_ok=True)
    temp = percorso.with_name(percorso.name + ".tmp")
    temp.write_text(json.dumps(dati, ensure_ascii=False, indent=1), encoding="utf8")
    for _ in range(20):  # su Windows l'antivirus puo' tenerlo aperto per un attimo
        try:
            return os.replace(temp, percorso)
        except PermissionError:
            time.sleep(0.1)
    os.replace(temp, percorso)


def leggi_json(percorso, altrimenti):
    try:
        return json.loads(percorso.read_text(encoding="utf8"))
    except FileNotFoundError:
        return altrimenti
    except (OSError, ValueError) as e:
        registra(f"non riesco a leggere {percorso.name}: {e!r}")
        try:
            percorso.replace(percorso.with_name(percorso.name + ".rotto"))
        except OSError:
            pass
        return altrimenti


def impostazione(nome, valore=None):
    """Legge una scelta salvata, oppure la salva se si passa un valore."""
    tutte = leggi_json(IMPOSTAZIONI, {})
    if valore is not None:
        tutte[nome] = valore
        scrivi_json(IMPOSTAZIONI, tutte)
    return tutte.get(nome)
