"""Prova tutta l'installazione dentro Windows (anche simulato) usando il PyTorch piccolo e modelli leggeri.

    set STUDIO_CPU=1
    .venv\\Scripts\\python.exe prove\\prova_installazione.py      (dalla cartella del programma gia' preparata da AVVIA)
"""
import asyncio
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import aiohttp  # noqa: E402
import catalogo  # noqa: E402
import comune  # noqa: E402
import flussi  # noqa: E402
import installazione  # noqa: E402
import motore  # noqa: E402

_CPU = "https://download.pytorch.org/whl/cpu/"
catalogo.RUOTE = [
    (_CPU + "torch-2.14.1%2Bcpu-cp312-cp312-win_amd64.whl", "torch-2.14.1+cpu-cp312-cp312-win_amd64.whl", None,
     "c52adc3bd526ff7fc5bdcc58fc4a76e6214d09951b646ffe5256ebd7ba60cef1"),
    (_CPU + "torchvision-0.29.1%2Bcpu-cp312-cp312-win_amd64.whl", "torchvision-0.29.1+cpu-cp312-cp312-win_amd64.whl", None,
     "361f943872f7763807912cc51d621f0172e8d481792f8c6f3fe1f63838a29e0c")]
for p in catalogo.PACCHETTI:  # al posto di 33 GB di modelli, due file piccoli ma veri
    p["file"] = {"immagini": ["rife"], "video": ["rvae"]}.get(p["id"], p["file"])
installazione.MARGINE_GB = 0
catalogo.COMPONENTI_GB = 1


def peso(url):
    import urllib.request
    with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=60) as r:
        return int(r.headers["Content-Length"])


catalogo.RUOTE = [(u, n, peso(u), s) for u, n, _, s in catalogo.RUOTE]


def fino_alla_fine(i, ferma_dopo=None):
    vista, inizio = None, time.time()
    while i.attiva():
        s = i.pubblico()
        if s["fase"] != vista:
            vista = s["fase"]
            print(f"{time.time() - inizio:5.0f} s  {vista}  (video pronti: {installazione.pronto_per('video')})", flush=True)
        if ferma_dopo and s["fatti"] > ferma_dopo:
            i.pausa()
            ferma_dopo = None
        time.sleep(0.3)
    return i.pubblico()


async def accendi():
    m = motore.Motore()
    m.sess = aiohttp.ClientSession()
    try:
        t = time.time()
        s = await m.pronto()
        print(f"motore acceso in {time.time() - t:.0f} s:", s["system"].get("pytorch_version"), flush=True)
        for genere, misura, n in (("foto", (320, 192), 1), ("video", (320, 192), 17)):
            f = motore.file_prodotto(await m.esegui(flussi.finto(genere, misura, n, 5)), "salva")
            print(genere, f.name, f.stat().st_size, flush=True)
    finally:
        m.chiudi()
        await m.sess.close()


if __name__ == "__main__":
    print("thread:", threading.active_count(), "windows:", comune.WINDOWS, "cpu:", comune.CPU, flush=True)
    i = installazione.Installazione()
    i.scegli([])
    i.avvia()
    s = fino_alla_fine(i, ferma_dopo=30_000_000)
    print("in pausa:", s["errore"] or "senza errori", "| da riprendere:", s["da_riprendere"], flush=True)
    i.avvia()
    s = fino_alla_fine(i)
    print("finita:", s["errore"] or "senza errori", "| completa:", s["completo"], flush=True)
    assert s["completo"] and not s["errore"], s
    asyncio.run(accendi())
    print("TUTTO BENE")
