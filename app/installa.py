"""Scarica il motore e i modelli. Si puo' rilanciare: salta cio' che c'e' gia'."""
import importlib.util
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile

from comune import (BASE, COMFY, COMFY_VERSIONE, ESRGAN, FILE_MODELLI, INGRANDITORE,
                    MODELLI, MOTORE, STRUMENTI, WINDOWS, modelli_mancanti)

MODELLI_GB, COMPONENTI_GB = 28, 15
TORCH = "https://download.pytorch.org/whl/cu130"
REALESRGAN = ("https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/"
              "realesrgan-ncnn-vulkan-20220424-%s.zip" % ("windows" if WINDOWS else "ubuntu"))


def scarica(url, dest):
    """Scarica con ripresa; il file prende il nome finale solo se e' completo."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    parziale = dest.with_name(dest.name + ".part")
    tentativi = 0
    while True:
        fatto = parziale.stat().st_size if parziale.exists() else 0
        req = urllib.request.Request(url, headers={"User-Agent": "installer", "Range": f"bytes={fatto}-"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                if r.status == 206:
                    totale = int(r.headers["Content-Range"].rsplit("/", 1)[1])
                else:
                    fatto, totale = 0, int(r.headers.get("Content-Length") or 0)
                ultimo = 0
                with open(parziale, "ab" if fatto else "wb") as f:
                    while blocco := r.read(1 << 20):
                        f.write(blocco)
                        fatto += len(blocco)
                        tentativi = 0
                        if time.time() - ultimo > 0.5:
                            ultimo = time.time()
                            perc = f"{fatto * 100 // totale}%" if totale else ""
                            print(f"\r  {dest.name}: {fatto / 1e9:.2f} di {totale / 1e9:.2f} GB {perc}   ",
                                  end="", flush=True)
            if totale and fatto < totale:
                raise OSError("connessione interrotta")
            break
        except urllib.error.HTTPError as e:
            if e.code == 416 and fatto:
                # Il .part e' gia' completo solo se la lunghezza coincide; altrimenti si riparte.
                if e.headers.get("Content-Range", "").rsplit("/", 1)[-1] == str(fatto):
                    break
                parziale.unlink()
                continue
            errore = e
        except OSError as e:
            errore = e
        tentativi += 1
        if tentativi > 8:
            raise SystemExit(f"\nNon riesco a scaricare {dest.name}: {errore}")
        print(f"\n  Connessione interrotta, riprovo ({tentativi})...")
        time.sleep(min(30, 3 * tentativi))
    os.replace(parziale, dest)
    print(f"\r  {dest.name}: fatto" + " " * 40)


def estrai(url, destinazione, togli_radice):
    temp = MOTORE / "temp"
    shutil.rmtree(temp, ignore_errors=True)
    archivio = MOTORE / "archivio.zip"
    archivio.unlink(missing_ok=True)
    scarica(url, archivio)
    with zipfile.ZipFile(archivio) as z:
        z.extractall(temp)
    origine = next(temp.iterdir()) if togli_radice else temp
    shutil.copytree(origine, destinazione, dirs_exist_ok=True)
    shutil.rmtree(temp, ignore_errors=True)
    archivio.unlink()


def pip(*args):
    uv = STRUMENTI / "uv.exe" if WINDOWS else shutil.which("uv")
    subprocess.run([str(uv), "pip", "install", "--python", sys.executable, *args], check=True)


def main():
    MOTORE.mkdir(exist_ok=True)
    liberi = shutil.disk_usage(BASE).free / 1e9
    presenti = sum(f.stat().st_size for f in MODELLI.rglob("*") if f.is_file()) / 1e9 if MODELLI.exists() else 0
    servono = max(0, MODELLI_GB - presenti) if modelli_mancanti() else 0
    if importlib.util.find_spec("torch") is None:
        servono += COMPONENTI_GB
    if liberi < servono:
        raise SystemExit(f"Servono circa {servono:.0f} GB liberi sul disco, qui ce ne sono {liberi:.0f}.")

    print("\n[1/4] Motore")
    versione = COMFY / ".versione"
    if not versione.exists() or versione.read_text() != COMFY_VERSIONE:
        estrai(f"https://github.com/comfyanonymous/ComfyUI/archive/refs/tags/{COMFY_VERSIONE}.zip", COMFY, True)
        versione.write_text(COMFY_VERSIONE)

    print("\n[2/4] Componenti (alcuni GB, ci vuole un po')")
    if os.environ.get("STUDIO_CPU"):
        pip("torch", "torchvision", "torchaudio")
    else:
        pip("torch", "torchvision", "torchaudio", "--index-url", TORCH)
    pip("-r", str(COMFY / "requirements.txt"), "imageio-ffmpeg")

    print("\n[3/4] Programma per il 4K")
    if not ESRGAN.exists():
        estrai(REALESRGAN, INGRANDITORE, False)
        if not WINDOWS:
            ESRGAN.chmod(0o755)

    print("\n[4/4] Modelli (circa 26 GB: puoi lasciarlo andare di notte)")
    for cartella, url in FILE_MODELLI:
        dest = MODELLI / cartella / url.rsplit("/", 1)[1]
        if not dest.exists():
            scarica(url, dest)

    if not os.environ.get("STUDIO_CPU"):
        ok = subprocess.run([sys.executable, "-c", "import torch,sys;sys.exit(not torch.cuda.is_available())"])
        if ok.returncode:
            raise SystemExit("La scheda NVIDIA non viene vista: aggiorna i driver da nvidia.com e riapri INSTALLA.bat.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as e:
        raise SystemExit(f"\nInstallazione dei componenti non riuscita (codice {e.returncode}).")
