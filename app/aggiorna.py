"""Aggiorna il programma quando lo chiede chi lo usa. Modelli, immagini e video non vengono toccati."""
import re
import shutil
import urllib.error
import urllib.request
import zipfile

from comune import BASE, MOTORE, Problema, registra
from scarico import SICURO

DEPOSITO = "luzzo99/a"
RAMI = ("claude/eager-johnson-0l9cfj", "HEAD")  # se il primo non c'e' piu' si usa quello principale
NOSTRI = ("app", "AVVIA.bat", "README.md", "ISTRUZIONI.txt")  # tutto il resto non si tocca
DOVE = {"AVVIA.bat": "strumenti/AVVIA.nuovo"}  # AVVIA e' in uso: lo scambia lui stesso alla ripartenza
MASSIMO = 60 * 2**20


def _prendi(url, massimo):
    richiesta = urllib.request.Request(url, headers={"User-Agent": "StudioVideo"})
    with urllib.request.urlopen(richiesta, timeout=30, context=SICURO) as r:
        dati = r.read(massimo + 1)
    if len(dati) > massimo:
        raise Problema("L'aggiornamento è troppo grande: qualcosa non va.")
    return dati


def _numeri(versione):
    return tuple(int(n) for n in re.findall(r"\d+", versione)[:3])


def _ultima():
    """(ramo, versione) pubblicata adesso."""
    for ramo in RAMI:
        try:
            v = _prendi(f"https://raw.githubusercontent.com/{DEPOSITO}/{ramo}/app/versione.txt", 100).decode().strip()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                continue
            raise
        if re.fullmatch(r"\d+(\.\d+){1,2}", v):
            return ramo, v
    raise Problema("Non trovo l'aggiornamento.")


def controlla(versione):
    try:
        _, nuova = _ultima()
    except (OSError, ValueError) as e:
        registra(f"controllo aggiornamenti: {e!r}")
        raise Problema("Non riesco a controllare: serve internet. Riprova tra poco.") from None
    return {"nuova": nuova, "disponibile": _numeri(nuova) > _numeri(versione)}


def applica(versione):
    """Scarica la nuova versione, la controlla e scambia i file. Se qualcosa va storto rimette quelli di prima."""
    temp = MOTORE / "temp" / "aggiornamento"
    shutil.rmtree(temp, ignore_errors=True)
    temp.mkdir(parents=True)
    try:
        ramo, nuova = _ultima()
        (temp / "nuovo.zip").write_bytes(_prendi(f"https://codeload.github.com/{DEPOSITO}/zip/{ramo}", MASSIMO))
        with zipfile.ZipFile(temp / "nuovo.zip") as z:
            z.extractall(temp / "aperto")
        radice = next(p for p in (temp / "aperto").iterdir() if p.is_dir())
        for f in ("app/server.py", "app/versione.txt", "app/static/index.html", "AVVIA.bat"):
            if not (radice / f).is_file():
                raise Problema("L'aggiornamento è incompleto: riprova più tardi.")
        for f in (radice / "app").glob("*.py"):
            compile(f.read_text(encoding="utf8"), f.name, "exec")
    except (OSError, ValueError, SyntaxError, zipfile.BadZipFile, StopIteration) as e:
        registra(f"aggiornamento non scaricato: {e!r}")
        raise Problema("Non riesco a scaricare l'aggiornamento. Riprova tra poco.") from None
    prima = MOTORE / "versione-precedente"
    shutil.rmtree(prima, ignore_errors=True)
    prima.mkdir(parents=True)
    fatti = []
    try:
        for nome in NOSTRI:
            if not (radice / nome).exists():
                continue
            if (BASE / nome).exists():
                (shutil.copytree if (BASE / nome).is_dir() else shutil.copy2)(BASE / nome, prima / nome)
            fatti.append(nome)
            _metti(radice / nome, BASE / DOVE.get(nome, nome))
    except OSError as e:
        registra(f"aggiornamento annullato: {e!r}")
        for nome in fatti:
            if nome not in DOVE and (prima / nome).exists():
                _metti(prima / nome, BASE / nome)
        raise Problema("Non riesco a sostituire i file. Riavvia il PC e riprova.") from None
    shutil.rmtree(temp, ignore_errors=True)
    registra(f"aggiornato dalla {versione} alla {nuova}")


def _metti(origine, dest):
    """Copia sopra, senza cancellare prima: a ogni istante c'e' un programma intero."""
    if origine.is_dir():
        shutil.copytree(origine, dest, dirs_exist_ok=True)
    else:
        shutil.copy2(origine, dest)
