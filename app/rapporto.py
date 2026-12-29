"""Il «Rapporto per l'assistenza»: solo dati tecnici, senza nomi, idee, foto, PIN o indirizzi."""
import getpass
import json
import os
import re
import socket
import time

import catalogo
import installazione
import sistema
from comune import BASE, IMPOSTAZIONI, MOTORE, REGISTRO, leggi_json

_DIARI = ((REGISTRO, 150), (MOTORE / "installazione.log", 60), (MOTORE / "motore.log", 120),
          (MOTORE / "motore-precedente.log", 60))


def anonimo(testo):
    """Toglie cartelle personali, nome utente, nome del PC, indirizzi di rete e chiavi."""
    for vero, finto in ((str(BASE), "<programma>"), (str(BASE).replace("\\", "/"), "<programma>"),
                        (os.path.expanduser("~"), "<utente>"), (socket.gethostname(), "<pc>"), (_utente(), "<utente>")):
        if len(vero) > 2:
            testo = re.sub(re.escape(vero), finto, testo, flags=re.I)
    # I nomi dei file cominciano con le prime parole dell'idea.
    testo = re.sub(r"(?i)((?:creazioni|altro|file)[\\/]+)[\w-]+(?=\.(?:png|jpe?g|mp4|mov))", r"\1<file>", testo)
    testo = re.sub(r"(?i)([a-z]:[\\/]+users[\\/]+)[^\\/\s\"']+", r"\1<utente>", testo)
    testo = re.sub(r"\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}(?=[:/\s,)\]]|$)", "<indirizzo>", testo)
    return re.sub(r"(?i)\b((?:pin|k|chiave)\s*[=:]\s*)[\w-]{4,}", r"\1<nascosto>", testo)


def _utente():
    try:
        return getpass.getuser()
    except (OSError, KeyError, ImportError):
        return ""


def _coda(percorso, righe):
    try:
        testo = percorso.read_text(encoding="utf8", errors="replace").replace("\r", "\n")
    except OSError:
        return ""
    utili = [r[:400] for r in testo.split("\n") if r.strip()]
    return "\n".join(utili[-righe:])


def scrivi(lavori, stato, versione):
    pc = sistema.riassunto(BASE)
    totale, libera, virtuale, virtuale_libera = sistema.memoria()
    parti = [f"STUDIO VIDEO {versione} - rapporto del {time.strftime('%d/%m/%Y %H:%M')}",
             json.dumps(pc, ensure_ascii=False, indent=1),
             f"RAM libera {libera} di {totale} GB; memoria virtuale libera {virtuale_libera} di {virtuale} GB",
             "Impostazioni: " + json.dumps(leggi_json(IMPOSTAZIONI, {}), ensure_ascii=False),
             "Motore pronto: %s, %s" % (installazione.python_pronto(), installazione.comfy_pronto()),
             "Pacchetti: " + ", ".join(f"{p['id']}={'si' if catalogo.installato(p['id']) else 'no'}"
                                       for p in catalogo.PACCHETTI),
             "Installazione: " + json.dumps(stato, ensure_ascii=False)]
    parti.append("Ultimi lavori:\n" + "\n".join(
        " ".join(str(x) for x in (l["tipo"], l.get("motore", ""), l.get("formato", ""), l.get("secondi", ""), l["stato"],
                                  f"{l.get('durata', '?')} s", l.get("misura", ""), l.get("errore", "")))
        for l in lavori[-25:]))
    for percorso, righe in _DIARI:
        if testo := _coda(percorso, righe):
            parti.append(f"===== {percorso.name}\n{testo}")
    return anonimo("\n\n".join(parti)) + "\n"
