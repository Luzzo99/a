"""Quello che cambia da un computer all'altro: scheda, memoria, disco, rete, sospensione, processi."""
import ctypes
import ipaddress
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
import traceback
from pathlib import Path

WINDOWS = os.name == "nt"
SENZA_FINESTRA = 0x08000000 if WINDOWS else 0  # CREATE_NO_WINDOW
CUDA_MINIMA = 13000  # il driver 580 e i successivi
DRIVER_MINIMO = 580
_VIRTUALI = ("vethernet", "wsl", "virtualbox", "vmware", "hyper-v", "docker", "vpn", "tap", "tun", "wireguard", "nord",
             "proton", "tailscale", "zerotier", "hamachi", "loopback", "bluetooth", "br-", "veth")

if WINDOWS:
    from ctypes import wintypes as w
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)


DRIVER_VECCHIO = ("Il driver della scheda NVIDIA è vecchio. Apri Impostazioni, scendi a «Il tuo PC» e tocca "
                  "«Apri la pagina del driver sul PC».")
SENZA_SCHEDA = ("Non trovo la scheda NVIDIA. Se è un portatile attacca la corrente e riprova. "
                "Se non basta, apri Impostazioni e guarda «Il tuo PC».")


def traccia():
    return traceback.format_exc()


def esegui(args, timeout=20):
    """Lancia un comando breve e restituisce il testo, oppure '' se non riesce."""
    try:
        r = subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=timeout,
                           stdin=subprocess.DEVNULL, creationflags=SENZA_FINESTRA)
        return r.stdout if r.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def powershell(file, *args):
    """Il comando per lanciare uno dei nostri script."""
    return ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(file), *map(str, args)]


# ---------------------------------------------------------------- scheda video

def _nvidia_smi():
    if trovato := shutil.which("nvidia-smi"):
        return trovato
    if WINDOWS:
        for base in (os.environ.get("SystemRoot", r"C:\Windows") + r"\System32",
                     os.environ.get("ProgramFiles", r"C:\Program Files") + r"\NVIDIA Corporation\NVSMI"):
            p = Path(base) / "nvidia-smi.exe"
            if p.exists():
                return str(p)
    return None


def scheda():
    """La scheda NVIDIA con piu' memoria: {'nome', 'gb', 'driver'} oppure None."""
    smi = _nvidia_smi()
    schede = []
    for riga in esegui([smi, "--query-gpu=name,memory.total,driver_version",
                        "--format=csv,noheader,nounits"]).splitlines() if smi else []:
        parti = [p.strip() for p in riga.split(",")]
        if len(parti) == 3 and parti[1].replace(".", "").isdigit():
            schede.append({"nome": parti[0], "gb": round(float(parti[1]) / 1024, 1), "driver": parti[2]})
    return max(schede, key=lambda s: s["gb"], default=None)


def cuda_del_driver():
    """13000 = CUDA 13.0. 0 = nessun driver NVIDIA."""
    try:
        d, v = ctypes.WinDLL("nvcuda.dll") if WINDOWS else ctypes.CDLL("libcuda.so.1"), ctypes.c_int()
        return v.value if d.cuDriverGetVersion(ctypes.byref(v)) == 0 else 0
    except (OSError, AttributeError):
        return 0


def driver_vecchio(s):
    """Decide la versione di CUDA; se non si riesce a leggere si guarda il numero del driver."""
    if v := cuda_del_driver():
        return v < CUDA_MINIMA
    try:
        return int(s["driver"].split(".")[0]) < DRIVER_MINIMO
    except (ValueError, KeyError, TypeError):
        return False


def corrente_scheda():
    """Temperatura e lavoro della scheda, per la pagina delle impostazioni."""
    smi = _nvidia_smi()
    riga = esegui([smi, "--query-gpu=temperature.gpu,utilization.gpu,memory.used", "--format=csv,noheader,nounits"], 8) \
        if smi else ""
    valori = re.findall(r"\d+", riga.splitlines()[0]) if riga else []
    return {"gradi": int(valori[0]), "lavoro": int(valori[1]), "mb": int(valori[2])} if len(valori) == 3 else None


# ---------------------------------------------------------------- memoria, disco, corrente

def memoria():
    """(RAM totale, RAM libera, memoria virtuale massima, memoria virtuale libera) in GB."""
    if WINDOWS:
        class Stato(ctypes.Structure):
            _fields_ = [("n", w.DWORD), ("carico", w.DWORD)] + [(c, ctypes.c_uint64) for c in "abcdefg"]
        s = Stato()
        s.n = ctypes.sizeof(s)
        if not k32.GlobalMemoryStatusEx(ctypes.byref(s)):
            return 0, 0, 0, 0
        return tuple(round(x / 2**30, 1) for x in (s.a, s.b, s.c, s.d))
    valori = dict(re.findall(r"(\w+):\s+(\d+) kB", Path("/proc/meminfo").read_text()))
    gb = lambda n: round(int(valori.get(n, 0)) / 2**20, 1)
    totale, libera, scambio = gb("MemTotal"), gb("MemAvailable"), gb("SwapTotal")
    return totale, libera, totale + scambio, libera + gb("SwapFree")


def ram_gb():
    return memoria()[0]


def _esistente(cartella):
    p = Path(cartella).resolve()
    while not p.exists() and p != p.parent:
        p = p.parent
    return p


def disco_libero_gb(cartella):
    return round(shutil.disk_usage(_esistente(cartella)).free / 1e9, 1)


def disco_ssd(cartella):
    """True = SSD, False = disco meccanico, None = non si riesce a sapere."""
    if not WINDOWS:
        return None

    class Domanda(ctypes.Structure):
        _fields_ = [("proprieta", w.DWORD), ("tipo", w.DWORD), ("altro", ctypes.c_ubyte * 4)]

    class Risposta(ctypes.Structure):
        _fields_ = [("versione", w.DWORD), ("misura", w.DWORD), ("meccanico", ctypes.c_ubyte)]

    k32.CreateFileW.restype = w.HANDLE
    k32.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, w.LPVOID, w.DWORD, w.DWORD, w.HANDLE]
    k32.DeviceIoControl.argtypes = [w.HANDLE, w.DWORD, w.LPVOID, w.DWORD, w.LPVOID, w.DWORD, w.LPVOID, w.LPVOID]
    k32.CloseHandle.argtypes = [w.HANDLE]
    disco = k32.CreateFileW(r"\\.\%s" % _esistente(cartella).drive, 0, 3, None, 3, 0, None)  # 3 = condiviso, esistente
    if disco in (None, w.HANDLE(-1).value):
        return None
    try:
        d, r, n = Domanda(7, 0), Risposta(), w.DWORD()  # 7 = StorageDeviceSeekPenaltyProperty
        ok = k32.DeviceIoControl(disco, 0x2D1400, ctypes.byref(d), ctypes.sizeof(d), ctypes.byref(r),
                                 ctypes.sizeof(r), ctypes.byref(n), None)
        return not r.meccanico if ok else None
    finally:
        k32.CloseHandle(disco)


def a_batteria():
    if not WINDOWS:
        return False

    class Stato(ctypes.Structure):
        _fields_ = [(c, ctypes.c_ubyte) for c in "abcd"] + [("e", w.DWORD), ("f", w.DWORD)]
    s = Stato()
    return bool(k32.GetSystemPowerStatus(ctypes.byref(s))) and s.a == 0


def smart_app_control():
    """True se Windows blocca i programmi che non conosce."""
    if not WINDOWS:
        return False
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\CI\Policy") as k:
            return winreg.QueryValueEx(k, "VerifiedAndReputablePolicyState")[0] == 1
    except OSError:
        return False


# ---------------------------------------------------------------- rete

def indirizzi_locali():
    """Gli indirizzi di casa di questo PC (Wi-Fi per primo), senza VPN e schede finte."""
    import psutil
    stati, trovati = psutil.net_if_stats(), []
    for nome, elenco in psutil.net_if_addrs().items():
        if not (stati.get(nome) and stati[nome].isup) or any(v in nome.lower() for v in _VIRTUALI):
            continue
        for a in elenco:
            if a.family == socket.AF_INET:
                ip = ipaddress.ip_address(a.address)
                if ip.is_private and not ip.is_loopback and not ip.is_link_local:
                    trovati.append((0 if re.search(r"wi-?fi|wlan|wireless", nome, re.I) else 1, a.address))
    return [ip for _, ip in sorted(trovati)]


# ---------------------------------------------------------------- finestra e processi

def niente_pausa_con_clic():
    """Un clic nella finestra nera bloccherebbe il programma: si spegne quella funzione di Windows."""
    if not WINDOWS:
        return
    k32.GetStdHandle.restype = w.HANDLE
    h, modo = w.HANDLE(k32.GetStdHandle(w.DWORD(-10 & 0xFFFFFFFF))), w.DWORD()
    if k32.GetConsoleMode(h, ctypes.byref(modo)):
        k32.SetConsoleMode(h, (modo.value & ~0x0040) | 0x0080)  # -QUICK_EDIT +EXTENDED_FLAGS


_gestore = None


def alla_chiusura(funzione):
    """Chiudere la finestra nera e' il modo normale di spegnere: prima di sparire si ha qualche secondo per salvare."""
    global _gestore
    if not WINDOWS:
        return

    def gestore(evento):
        if evento in (2, 5, 6):  # finestra chiusa, uscita dall'utente, spegnimento
            funzione()
        return False  # il resto lo fa Windows

    _gestore = ctypes.WINFUNCTYPE(w.BOOL, w.DWORD)(gestore)
    k32.SetConsoleCtrlHandler(_gestore, True)


_sveglio = set()


def non_dormire(attivo, chi="lavoro"):
    """Impedisce a Windows di sospendersi (lo schermo puo' spegnersi). Va chiamato sempre dallo stesso thread."""
    (_sveglio.add if attivo else _sveglio.discard)(chi)
    if WINDOWS:
        k32.SetThreadExecutionState.argtypes = [w.DWORD]
        k32.SetThreadExecutionState(0x80000000 | (0x00000001 if _sveglio else 0))


_gruppo = None


def lega_al_programma(proc):
    """Su Windows, se la finestra nera viene chiusa di colpo si chiudono anche motore e ingranditore."""
    global _gruppo
    if not WINDOWS:
        return

    class Base(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("LimitFlags", w.DWORD), ("c", ctypes.c_size_t),
                    ("d", ctypes.c_size_t), ("e", w.DWORD), ("f", ctypes.c_size_t), ("g", w.DWORD), ("h", w.DWORD)]

    class Estesa(ctypes.Structure):
        _fields_ = [("Base", Base), ("Io", ctypes.c_uint64 * 6), ("m", ctypes.c_size_t * 4)]

    k32.CreateJobObjectW.restype = w.HANDLE
    k32.CreateJobObjectW.argtypes = [w.LPVOID, w.LPCWSTR]
    k32.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, w.LPVOID, w.DWORD]
    k32.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    if _gruppo is None:
        _gruppo = k32.CreateJobObjectW(None, None)
        limiti = Estesa()
        limiti.Base.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        k32.SetInformationJobObject(_gruppo, 9, ctypes.byref(limiti), ctypes.sizeof(limiti))
    k32.AssignProcessToJobObject(_gruppo, w.HANDLE(int(proc._handle)))


def ambiente_motore():
    env = dict(os.environ, PYTHONUTF8="1", PYTHONUNBUFFERED="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
               DO_NOT_TRACK="1")
    for nome in ("PYTHONPATH", "PYTHONHOME"):
        env.pop(nome, None)
    if WINDOWS:  # qui il pacchetto msvc-runtime mette i file di Visual C++ che servono a PyTorch
        env["PATH"] = str(Path(sys.executable).parent) + os.pathsep + env.get("PATH", "")
    return env


def acceso_da():
    """Quando e' stato acceso il PC (secondi dal 1970)."""
    import psutil
    try:
        return psutil.boot_time()
    except (OSError, RuntimeError):
        return time.time()


def riassunto(cartella):
    s = scheda()
    ram, _, virtuale, _ = memoria()
    return {"scheda": s, "driver_vecchio": bool(s and driver_vecchio(s)), "cuda": cuda_del_driver(), "ram": ram,
            "virtuale": virtuale, "disco": disco_libero_gb(cartella), "ssd": disco_ssd(cartella),
            "batteria": a_batteria(), "blocco_app": smart_app_control(),
            "sistema": f"{platform.system()} {platform.release()} ({platform.version()})",
            "python": sys.version.split()[0]}
