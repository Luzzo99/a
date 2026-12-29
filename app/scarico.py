"""Scarica file grandi: riprende dopo un'interruzione e controlla che il file sia integro."""
import hashlib
import http.client
import os
import re
import shutil
import ssl
import time
import urllib.error
import urllib.request

import truststore

from comune import orologio

# Il controllo di Windows aggiunge da solo i certificati che mancano; quello di Python si fermerebbe.
SICURO = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
BLOCCO = 1 << 20
MARGINE_DISCO = 2 * 10**9
PAZIENZA = 6 * 3600  # secondi senza ricevere nulla prima di arrendersi: regge un router spento di notte


class Fermato(Exception):
    """L'utente ha messo in pausa."""


class ErroreScarico(Exception):
    """Errore con un messaggio gia' adatto a chi usa l'app."""


def _attendi(secondi, ferma):
    fine = time.monotonic() + secondi
    while time.monotonic() < fine:
        if ferma():
            raise Fermato
        time.sleep(0.25)


def _pausa(errore, tentativo):
    """Quanto aspettare prima di riprovare; se il sito indica un tempo, si rispetta."""
    if isinstance(errore, urllib.error.HTTPError) and errore.headers:
        chiesto = errore.headers.get("Retry-After", "")
        if chiesto.isdigit():
            return min(3600, int(chiesto) + 1)
        # Hugging Face usa un'altra intestazione, per esempio  "resolvers";r=0;t=199
        if errore.code == 429 and (m := re.search(r";\s*t=(\d+)", errore.headers.get("RateLimit", ""))):
            return min(3600, int(m[1]) + 1)
    return min(60, 2 ** min(tentativo, 6))


def _apri(url, inizio):
    testate = {"User-Agent": "studio-video-installer", "Accept-Encoding": "identity"}
    if inizio:
        testate["Range"] = f"bytes={inizio}-"
    return urllib.request.urlopen(urllib.request.Request(url, headers=testate), timeout=60, context=SICURO)


def raggiungibile(url):
    """Internet c'e' e il sito risponde?"""
    try:
        _apri(url, 0).close()
        return True
    except (OSError, http.client.HTTPException):
        return False


def impronta_di(percorso, ferma=lambda: False, letti=lambda n: None):
    """L'impronta di un file che e' gia' sul disco."""
    impronta = hashlib.sha256()
    with open(percorso, "rb") as f:
        while pezzo := f.read(BLOCCO * 8):
            if ferma():
                raise Fermato
            impronta.update(pezzo)
            letti(len(pezzo))
    return impronta


def scarica(url, dest, dimensione=None, sha256=None, progresso=lambda fatti, totale: None,
            ferma=lambda: False, avviso=lambda testo: None):
    """Il file prende il nome finale solo quando e' completo e verificato."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    parziale = dest.with_name(dest.name + ".parziale")
    tentativo = guasti = 0
    ultima_notizia = orologio()
    while True:
        fatti = parziale.stat().st_size if parziale.exists() else 0
        if dimensione and fatti > dimensione:
            parziale.unlink()
            fatti = 0
        impronta = impronta_di(parziale, ferma) if fatti else hashlib.sha256()
        if dimensione and shutil.disk_usage(dest.parent).free < dimensione - fatti + MARGINE_DISCO:
            gb = (dimensione - fatti + MARGINE_DISCO) / 1e9
            raise ErroreScarico(f"Spazio sul disco insufficiente: servono ancora circa {gb:.0f} GB liberi.")
        totale = dimensione
        try:
            if not (dimensione and fatti == dimensione):
                with _apri(url, fatti) as r:
                    if "text/html" in r.headers.get("Content-Type", ""):
                        raise ConnectionError("il Wi-Fi chiede di accedere da una pagina web")
                    if fatti and r.status != 206:  # il sito non sa riprendere: si riparte
                        fatti, impronta = 0, hashlib.sha256()
                    lunghezza = r.headers.get("Content-Length")
                    totale = dimensione or (fatti + int(lunghezza) if lunghezza else None)
                    with open(parziale, "ab" if fatti else "wb") as f:
                        while pezzo := r.read(BLOCCO):
                            f.write(pezzo)
                            impronta.update(pezzo)
                            fatti += len(pezzo)
                            tentativo, ultima_notizia = 0, orologio()
                            progresso(fatti, totale)
                            if ferma():
                                raise Fermato
                        f.flush()
                        os.fsync(f.fileno())  # se manca la corrente adesso, il file non resta pieno di zeri
                if totale and fatti < totale:
                    raise ConnectionError("connessione chiusa prima della fine")
        except (OSError, http.client.HTTPException) as e:  # comprende URLError, HTTPError e timeout
            if isinstance(e, urllib.error.HTTPError):
                if e.code == 416 and parziale.exists():  # richiesta oltre la fine: il pezzo salvato non e' buono
                    parziale.unlink()
                elif e.code in (401, 404, 410, 451) and tentativo >= 2:
                    raise ErroreScarico(f"Il file {dest.name} non è più disponibile sul sito dei modelli "
                                        f"(codice {e.code}).") from e
            elif getattr(e, "errno", None) == 28 or getattr(e, "winerror", None) == 112:
                raise ErroreScarico("Il disco è pieno. Libera spazio e riprova.") from e
            elif isinstance(getattr(e, "reason", e), ssl.SSLCertVerificationError):
                raise ErroreScarico("Il collegamento non risulta sicuro: controlla che data e ora del PC siano "
                                    "giuste, oppure che l'antivirus non blocchi i download.") from e
            tentativo += 1
            if orologio() - ultima_notizia > PAZIENZA:
                raise ErroreScarico("La connessione manca da troppo tempo. Controlla internet e riprova: "
                                    "si riparte da dove eri arrivato.") from e
            pausa = _pausa(e, tentativo)
            avviso("Il sito chiede di aspettare un po'" if getattr(e, "code", 0) == 429 else
                   "Connessione interrotta, riprovo da solo")
            _attendi(pausa, ferma)
            continue
        if (dimensione and fatti != dimensione) or (sha256 and impronta.hexdigest() != sha256):
            parziale.unlink(missing_ok=True)
            guasti += 1
            if guasti >= 2:
                raise ErroreScarico(f"Il file {dest.name} arriva danneggiato. Riprova più tardi.")
            avviso("Il file era danneggiato, lo scarico di nuovo")
            continue
        for _ in range(60):  # su Windows l'antivirus puo' tenere aperto il file finche' non l'ha controllato
            try:
                os.replace(parziale, dest)
                return dest
            except PermissionError:
                _attendi(2, ferma)
        raise ErroreScarico(f"L'antivirus tiene bloccato il file {dest.name}. Riavvia il PC e riprova.")
