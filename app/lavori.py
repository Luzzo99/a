"""La coda dei lavori: ogni lavoro e' una fila di passaggi, con una sola barra e la stima del tempo rimasto."""
import asyncio
import contextlib
import random
import re
import shutil
import time
import uuid

from PIL import Image, ImageOps

import catalogo
import flussi
import frasi
import montaggio
import motore as m
import preset
import sistema
from comune import ALTRO, CREAZIONI, INGRESSO, MOTORE, PROVA, Annullato, Problema, impostazione, leggi_json, \
    orologio, registra, ricorda, ricordo, scrivi_json

ARCHIVIO = ALTRO / "archivio.json"
TEMPI = MOTORE / "tempi.json"
FINITI = ("fatto", "errore", "annullato")
RIPOSO = 600            # secondi senza lavori prima di spegnere il motore e liberare la scheda
LIMITE_PEZZO_4K = 900   # se un pezzo ci mette di piu', su questo PC conviene l'altro metodo
VIDEO_SECONDI = 60      # i video caricati piu' lunghi vengono accorciati: il 4K durerebbe ore
# Se il motore si chiude da solo si riprova con piu' cautela; si ricorda il livello che funziona.
PRUDENZA = ([], ["--disable-pinned-memory"],
            ["--disable-pinned-memory", "--disable-fast-disk", "--disable-comfy-compiler"],
            ["--disable-pinned-memory", "--disable-fast-disk", "--disable-comfy-compiler", "--disable-dynamic-vram"])
_INTERNI = {"seme", "tentativi", "testi", "clip", "prima", "rifinito", "grezzo"}  # la pagina non li riceve
# Quanto pesa ogni passaggio finche' non si conoscono i tempi veri di questo PC.
_PESI = {"testi": 1, "scena": 2, "foto": 2, "ritocco": 2, "video": 8, "4k": 4, "suono": 1, "unisci": 0.5}
# A che punto e' un passaggio quando il motore lavora su un certo nodo: (inizio, fine).
_NODI = {"ks": (0.2, 0.8), "ks1": (0.1, 0.45), "ks2": (0.45, 0.85), "dec": (0.85, 0.95), "inter": (0.95, 1)}


class TroppoLento(Problema):
    pass


class NonAdatta(Problema):
    """Un'idea che il programma non realizza: qui non si prova «alla buona» con il testo originale."""


def nuovo_seme():
    return random.randrange(2**31)


# ---------------------------------------------------------------- barra e tempi

class Avanzamento:
    """Unisce i passaggi in una sola barra e impara quanto durano davvero su questo PC."""

    def __init__(self, passi):
        """passi = [(chiave, quanti)]: il tempo imparato vale per uno, poi si moltiplica."""
        self.tempi = leggi_json(TEMPI, {})
        self.passi = list(passi)
        self.fatti = 0
        self.scritti = set()  # i testi gia' cominciati
        self.etichetta = ""
        self.inizio = None
        self.quota, self.base, self.fetta = 0, 0, 1

    def _previsto(self, chiave, quanti):
        """Secondi previsti; se questa misura non si e' mai fatta si parte da quella piu' simile."""
        uno = self.tempi.get(chiave)
        if uno is None and chiave.startswith("video:"):
            famiglia = chiave[:chiave.index(":", 6) + 1]
            simili = [(k, v) for k, v in self.tempi.items() if k.startswith(famiglia)]
            if simili:
                k, v = simili[-1]
                uno = v * _mole(chiave) / _mole(k)
        return uno * quanti if uno else None

    @contextlib.contextmanager
    def passo(self, chiave, etichetta, quanti=1, da=None):
        """da: quando e' cominciato davvero, se si riprende un passaggio fatto a meta'."""
        if self.fatti < len(self.passi):
            self.passi[self.fatti] = (chiave, quanti)  # quello vero puo' essere diverso da quello previsto
        else:
            self.passi.append((chiave, quanti))
        self.etichetta, self.inizio = etichetta, orologio() if da is None else da
        self.quota, self.base, self.fetta = 0, 0, 1
        self.scritti.clear()
        yield
        durata = (orologio() - self.inizio) / quanti
        self.tempi = leggi_json(TEMPI, {})
        prima = self.tempi.pop(chiave, None)  # tolto e rimesso: l'ultimo imparato sta in fondo
        self.tempi[chiave] = round(durata if prima is None else prima * 0.5 + durata * 0.5, 2)
        scrivi_json(TEMPI, self.tempi)
        self.fatti += 1
        self.inizio, self.quota = None, 0

    def pezzo(self, i, quanti, fine=1.0):
        """Il passaggio e' fatto di piu' giri del motore: la barra avanza giro dopo giro."""
        self.base, self.fetta = i / quanti * fine, fine / quanti
        self.quota = max(self.quota, self.base)

    def dal_motore(self, nodo, quota):
        a, b = _NODI.get(nodo, (0, 0))
        if str(nodo).startswith("testo_"):  # si scrivono uno dopo l'altro, e finiscono quasi sempre prima di meta' del limite
            self.scritti.add(nodo)
            quanti = max(len(self.scritti), self.passi[self.fatti][1])
            a, b, quota = (len(self.scritti) - 1) / quanti, len(self.scritti) / quanti, min(0.9, quota * 2)
        self.quota = max(self.quota, self.base + self.fetta * (a + (b - a) * quota))

    def misura(self):
        """(quanto e' fatto da 0 a 1, secondi che mancano oppure None se non si sa ancora)."""
        previsti = [self._previsto(*p) for p in self.passi]
        pesi = [_PESI[c.split(":")[0]] * q for c, q in self.passi]
        # Quelli mai misurati si immaginano in proporzione agli altri: su un PC piu' lento o piu' svelto la barra non salta.
        noti = [(v, p) for v, p in zip(previsti, pesi) if v]
        uno = sum(v for v, _ in noti) / sum(p for _, p in noti) if noti else 1
        pesi = [v or p * uno for v, p in zip(previsti, pesi)]
        fatto, restano = sum(pesi[:self.fatti]), None
        if self.fatti < len(pesi):
            passati = orologio() - self.inizio if self.inizio is not None else 0
            previsto = previsti[self.fatti]
            if previsto and self.quota > 0.15 and passati > previsto:  # oggi va piu' piano del solito
                previsto = passati / self.quota
            quota = min(0.97, max(self.quota, passati / previsto)) if previsto else self.quota
            fatto += pesi[self.fatti] * quota
            if previsto and all(previsti[self.fatti:]):
                restano = round(max(5, previsto - passati) + sum(pesi[self.fatti + 1:]))
        return round(min(0.99, fatto / (sum(pesi) or 1)), 3), restano


def _mole(chiave):
    """Quanto lavoro c'e' in «video:motore:LARGHEZZAxALTEZZA:FOTOGRAMMI»."""
    _, _, misura, n = chiave.split(":")
    w, h = map(int, misura.split("x"))
    return w * h * int(n)


# ---------------------------------------------------------------- la coda

class Lavori:
    def __init__(self, motore):
        self.motore = motore
        self.opzioni_base = list(motore.opzioni)
        self._prudenza(ricordo("prudenza", 0))
        self.elenco = leggi_json(ARCHIVIO, [])
        self.versione = 1
        self.attivo = self.avanzamento = None
        self.anteprima, self.numero_anteprima = None, 0
        self.da_annullare = set()
        self.salvo = False  # il video del lavoro in corso c'e' gia': manca solo questo ("suono" o "quattrok")
        self.in_arrivo = {}
        self.sveglia = asyncio.Event()
        for l in self.elenco:
            if l["stato"] == "in corso":  # il programma si e' chiuso di colpo a meta': si riprova una volta da solo
                l["tentativi"] = l.get("tentativi", 0) + 1
                l["stato"] = "in coda" if l["tentativi"] <= 1 else "errore"
                if l["stato"] == "errore":
                    l["errore"] = "Il programma si è chiuso due volte durante questo lavoro."
            elif l["stato"] == "arrivo":
                self._converti(l)
        for l in [x for x in self.elenco if x["stato"] == "annullato"]:
            self.elenco.remove(l)
            for nome in self._suoi(l):
                with contextlib.suppress(OSError):
                    trova_file(nome).unlink(missing_ok=True)
        for f in ALTRO.glob("caricato-*.video"):  # caricamenti interrotti
            if f.name not in {l.get("grezzo") for l in self.elenco}:
                with contextlib.suppress(OSError):
                    f.unlink()
        self.salva()
        if any(l["stato"] == "in coda" for l in self.elenco):
            self.sveglia.set()

    def _prudenza(self, livello):
        self.livello = min(livello, len(PRUDENZA) - 1)
        self.motore.opzioni = self.opzioni_base + PRUDENZA[self.livello]

    def dimentica(self):
        """Dopo «Controlla e ripara» il motore riparte al massimo."""
        self._prudenza(0)

    # ------------------------------------------------------------ archivio

    def salva(self):
        self.versione += 1
        scrivi_json(ARCHIVIO, self.elenco, copia=True)

    def metti_da_parte(self):
        """Il programma si chiude: il lavoro a meta' tornera' in fila alla prossima apertura, senza contarlo come guasto."""
        l = self.attivo
        if l and l["stato"] == "in corso":
            fermato = l["id"] in self.da_annullare  # chi lo usa lo stava gia' fermando: non deve ripartire da solo
            if fermato and self.salvo:  # aveva fermato solo l'audio o il 4K: il video va in galleria lo stesso
                l |= {"quattrok": False} if self.salvo == "quattrok" else {"suono": "", "quattrok": False}
            l["stato"] = "annullato" if fermato and not self.salvo else "in coda"
            self.salva()

    def trova(self, id_):
        return next((l for l in self.elenco if l["id"] == id_), None)

    @staticmethod
    def nuovo(tipo, **campi):
        return {"id": uuid.uuid4().hex[:12], "tipo": tipo, "stato": "in coda", "creato": round(time.time()),
                "seme": nuovo_seme(), **{k: v for k, v in campi.items() if v not in (None, "", False, [])}}

    def aggiungi(self, l):
        self.elenco.append(l)
        self.salva()
        self.sveglia.set()
        return l

    def riprova(self, l):
        """Un lavoro non riuscito torna in fila com'era: quello che aveva gia' fatto resta buono."""
        for k in ("errore", "tentativi", "nota"):
            l.pop(k, None)
        l["stato"] = "in coda"
        self.salva()
        self.sveglia.set()

    def pubblico(self, l):
        r = {k: v for k, v in l.items() if k not in _INTERNI}
        if l is self.attivo and self.avanzamento:
            r["avanzamento"], r["restano"] = self.avanzamento.misura()
            r["passo"] = self.avanzamento.etichetta
            r["anteprima"] = self.numero_anteprima if self.anteprima else 0
            r["salvo"] = bool(self.salvo)
        if l.get("misura"):
            r["in4k"] = montaggio.in_4k(*l["misura"])
        return r

    def stima(self, l):
        """Quanti secondi ci vorranno, oppure None se questo PC non l'ha mai fatto."""
        return Avanzamento(self._previsti(l)).misura()[1]

    def annulla(self, l):
        if l["stato"] == "in coda":
            l["stato"] = "annullato"
            self.salva()
        elif l["stato"] in ("in corso", "arrivo"):
            self.da_annullare.add(l["id"])

    @staticmethod
    def sorgenti(l):
        """I file di partenza di un lavoro."""
        return {l.get("foto"), l.get("foto_fine"), l.get("origine_file"), *l.get("altre", []), *l.get("pezzi", [])} - {None}

    def in_uso(self, l):
        """Un lavoro non finito sta usando questo file?"""
        suoi = {l.get("file"), l.get("scena")} - {None}
        return any(x["stato"] not in FINITI and x is not l and suoi & self.sorgenti(x) for x in self.elenco)

    @staticmethod
    def _suoi(l):
        """I file creati da un lavoro, il principale per primo."""
        scene = [s["scena"] for s in l.get("scene", []) if isinstance(s, dict) and s.get("scena")]
        nomi = [l.get("file"), l.get("miniatura"), l.get("scena"), *l.get("clip", []), *scene,
                *(p.name for p in ALTRO.glob(f"{l['id']}-4k*.mp4"))]
        return [n for n in dict.fromkeys(nomi) if n]

    async def elimina(self, l):
        usati = {v for x in self.elenco if x is not l for v in (
            x.get("file"), x.get("scena"), x.get("miniatura"), x.get("foto"), x.get("foto_fine"), *x.get("altre", []))}
        for nome in self._suoi(l):
            if nome not in usati:
                await asyncio.to_thread(_cancella, trova_file(nome))
        if l in self.elenco:
            self.elenco.remove(l)
            self.salva()

    # ------------------------------------------------------------ video caricati

    def ricevi(self, grezzo):
        """Un video caricato si prepara subito, senza aspettare la fila: la scheda video non serve."""
        l = self.nuovo("importato", idea="Video caricato", grezzo=grezzo.name)
        l["stato"] = "arrivo"
        self.aggiungi(l)
        self._converti(l)
        return l

    def _converti(self, l):
        self.in_arrivo[l["id"]] = asyncio.create_task(self._prepara_arrivo(l))

    async def _prepara_arrivo(self, l):
        grezzo, nome = ALTRO / l["grezzo"], f"video-{l['id'][:5]}.mp4"
        try:
            d = await montaggio.importa(grezzo, CREAZIONI / nome, VIDEO_SECONDI, lambda: l["id"] in self.da_annullare)
            await self._scheda_video(l, nome)
            if d["secondi"] > VIDEO_SECONDI + 1:
                l["nota"] = "Il video era lungo: ho tenuto il primo minuto."
            l["stato"] = "fatto"
        except asyncio.CancelledError:  # il programma si chiude: si ricomincia alla riapertura
            raise
        except Annullato:
            l["stato"] = "annullato"
        except Exception as e:
            registra(f"video caricato non riuscito: {e!r}")
            l["stato"], l["errore"] = "errore", str(e) if isinstance(e, Problema) else "Questo video non si apre."
        if l["stato"] != "fatto":
            (CREAZIONI / nome).unlink(missing_ok=True)
        grezzo.unlink(missing_ok=True)
        l.pop("grezzo", None)
        self.da_annullare.discard(l["id"])
        self.in_arrivo.pop(l["id"], None)
        self.salva()

    # ------------------------------------------------------------ ciclo

    async def ciclo(self):
        while True:
            fila = [x for x in self.elenco if x["stato"] == "in coda"]
            if not fila:
                self.sveglia.clear()
                try:
                    await asyncio.wait_for(self.sveglia.wait(), RIPOSO)
                except asyncio.TimeoutError:
                    await asyncio.to_thread(self.motore.chiudi)
                    await self.sveglia.wait()
                continue
            # Dividere un'idea in scene dura poco e c'e' qualcuno che aspetta: passa davanti.
            l = next((x for x in fila if x["tipo"] == "copione"), fila[0])
            try:
                await self._svolgi(l)
            except OSError as e:  # disco pieno proprio mentre si salvava: la fila non deve fermarsi per sempre
                registra(f"la fila si e' inceppata: {e!r}")
                l["stato"], l["errore"] = "errore", "Il disco è pieno o bloccato. Libera spazio e tocca «Riprova»."
                self.attivo = self.avanzamento = None
                await asyncio.sleep(5)

    async def _svolgi(self, l):
        l["stato"], l["partito"], inizio = "in corso", round(time.time()), orologio()
        self.attivo, self.anteprima, self.salvo = l, None, False
        self.avanzamento = Avanzamento(self._previsti(l))
        self.salva()
        sistema.non_dormire(True)
        try:
            if sistema.disco_libero_gb(CREAZIONI) < 3 and not PROVA:
                raise Problema("Il disco è quasi pieno: libera qualche GB e riprova.")
            await getattr(self, "_fai_" + l["tipo"].replace("4k", "quattrok"))(l)
            l["stato"] = "fatto"
            l.pop("errore", None)
            self._via_pezzi(l)
        except Annullato:
            l["stato"] = "annullato"
        except Problema as e:
            l["stato"], l["errore"] = "errore", str(e)
        except asyncio.CancelledError:  # il programma si sta chiudendo: il lavoro ripartira' alla riapertura
            self.metti_da_parte()
            raise
        except Exception as e:
            registra(f"errore imprevisto nel lavoro {l['tipo']}: {e!r}\n{sistema.traccia()}")
            l["stato"], l["errore"] = "errore", ("Errore imprevisto. Apri Impostazioni e tocca «Rapporto per "
                                                 "l'assistenza».")
        l["durata"] = round(l.get("durata", 0) + orologio() - inizio)
        for k in ("tentativi", "partito"):
            l.pop(k, None)
        self.da_annullare.discard(l["id"])
        self.attivo = self.avanzamento = None
        sistema.non_dormire(False)
        montaggio.pulisci_lavoro()
        self._pulisci_motore()
        self.salva()

    @staticmethod
    def _via_pezzi(l):
        """A lavoro finito i pezzi intermedi non servono piu'."""
        for p in [*map(trova_file, l.pop("clip", [])), *ALTRO.glob(f"{l['id']}-4k*.mp4")]:
            with contextlib.suppress(OSError):
                p.unlink(missing_ok=True)

    @staticmethod
    def _pulisci_motore():
        for cartella in (INGRESSO, m.USCITA):
            for f in cartella.glob("*"):
                if f.is_file():
                    with contextlib.suppress(OSError):
                        f.unlink()

    def _annullato(self):
        return self.attivo["id"] in self.da_annullare

    def _mostra(self, jpeg):
        self.anteprima = jpeg
        self.numero_anteprima += 1

    def _nota(self, l, testo):
        """Un avviso che resta scritto accanto alla creazione."""
        registra(f"nota: {testo}")
        if testo not in l.get("nota", ""):
            l["nota"] = f"{l.get('nota', '')} {testo}".strip()

    def _pezzo_fatto(self, l):
        """Un passaggio lungo e' finito e salvato: da qui in poi un'interruzione non lo fa rifare."""
        l.pop("tentativi", None)
        self.salva()

    async def _motore(self, grafo, nodo="salva", limite=None, tieni=False):
        """Esegue una ricetta. Se il motore si chiude da solo lo riavvia con piu' prudenza."""
        scade = orologio() + limite if limite else None
        troppo = lambda: scade is not None and orologio() > scade
        partenza = self.livello
        while True:
            try:
                uscite = await self.motore.esegui(grafo, self.avanzamento.dal_motore, self._mostra,
                                                  lambda: self._annullato() or troppo(), tieni)
            except Annullato:
                if not self._annullato() and troppo():
                    raise TroppoLento("Questo passaggio è troppo lento sul tuo PC.") from None
                raise
            except m.Caduto:
                if self.livello + 1 >= len(PRUDENZA):  # non dipendeva da quello: si torna com'era
                    self._prudenza(partenza)
                    raise
                self._prudenza(self.livello + 1)
                registra(f"il motore riparte con prudenza {self.livello}")
                continue
            if self.livello > partenza:  # solo adesso si sa che serviva; tra una settimana si riprova al massimo
                ricorda("prudenza", self.livello, 7)
            return uscite if nodo is None else m.file_prodotto(uscite, nodo)

    # ------------------------------------------------------------ che cosa resta da fare

    def _testi_mancanti(self, l):
        """I testi che il modello deve ancora scrivere: dove non ci e' riuscito c'e' l'idea com'era, e si riprova."""
        tipo, voci = l["tipo"], []
        if tipo == "storia":
            voci = [f"{c}{i}" for i, s in enumerate(l["scene"]) for c in ("foto", "moto")
                    if s.get("testi", {}).get(c, s["idea"]) == s["idea"]]
        elif tipo == "ritocco":
            voci = ["ritocco"]
        elif tipo in ("foto", "video", "allunga"):
            voci = (["foto"] if tipo != "allunga" and not l.get("foto") else []) + (["moto"] if tipo != "foto" else [])
            if _idea_pronta(l):
                voci = []
        if l.get("suono") == "auto":
            voci.append("suono")
        return [v for v in voci if l.get("testi", {}).get(v) in (None, l["idea"], l.get("testo_suono"))]

    def _previsti(self, l):
        """I passaggi che questo lavoro fara', per disegnare la barra fin dall'inizio."""
        tipo, passi = l["tipo"], []
        testi = [] if PROVA or impostazione("traduci") == "no" else self._testi_mancanti(l)
        if tipo == "copione":
            return [("testi:scene", 1)]
        if testi:
            passi.append(("testi", len(testi)))
        fatte = [trova_file(c).exists() for c in l.get("clip", [])]
        if tipo in ("foto", "ritocco"):
            passi.append((tipo, 1))
        if tipo in ("video", "allunga", "storia"):
            nome = l.get("motore", "veloce")
            misure = flussi.MISURE_VIDEO[nome][l["formato"]]
            w, h = misure[min(self._gradino(nome), len(misure) - 1)]
            video = (f"video:{nome}:{w}x{h}:{flussi.fotogrammi(nome, l.get('secondi', '5'))}", 1)
            scene = l["scene"] if tipo == "storia" else [l]
            for i, s in enumerate(scene):
                if i < len(fatte) and fatte[i]:
                    continue
                if tipo != "allunga" and not l.get("foto" if tipo == "video" else "-") and not s.get("scena"):
                    passi.append(("scena:stesso" if self._stesso(l) and (i or l.get("foto")) else "scena", 1))
                passi.append(video)
            if tipo == "allunga" and self._da_rifinire(l):
                passi.append(self._passo_4k(self._secondi(l | {"origine": None})))
            if tipo != "video":
                passi.append(("unisci", 1))
        if tipo == "unisci":
            passi.append(("unisci", 1))
        if l.get("suono"):
            passi.append(("suono", 1))
        if tipo == "4k" or l.get("quattrok"):
            passi.append(self._passo_4k(self._secondi(l)))
        return passi

    def _secondi(self, l):
        """Quanto durera' il video finito; 0 = e' una foto."""
        prima = (self.trova(l["origine"]) or {}).get("durata_video", 0) if l.get("origine") else 0
        n, fps = flussi.risultato(l.get("motore", "veloce"), l.get("secondi", "5"))
        return prima + {"video": n / fps, "allunga": n / fps, "storia": n / fps * len(l.get("scene", []))}.get(l["tipo"], 0)

    @staticmethod
    def _metodo_4k():
        """«nuovo» ridisegna i dettagli, «classico» ingrandisce soltanto ma funziona ovunque.

        «ripiego» e' il classico usato perche' il nuovo non e' riuscito per due volte di fila.
        """
        if not (catalogo.installato("quattrok") or PROVA) or impostazione("metodo_4k") == "classico":
            return "classico"
        return "ripiego" if ricordo("quattrok_no", 0) > 1 else "nuovo"

    def _passo_4k(self, secondi, metodo=None):
        metodo = metodo or self._metodo_4k().replace("ripiego", "classico")
        return (f"4k:{metodo}", max(1, round(secondi))) if secondi else (f"4k:{metodo}:foto", 1)

    def _da_rifinire(self, l):
        """Attaccato a un video molto definito, il pezzo nuovo sembrerebbe sfocato: prima lo si porta in 4K."""
        misura = (self.trova(l.get("origine")) or {}).get("misura")
        return bool(misura) and min(misura) >= 1000 and self._metodo_4k() == "nuovo" and not l.get("rifinito")

    @staticmethod
    def _stesso(l):
        return bool(l.get("stesso")) and (PROVA or catalogo.installato("ritocco"))

    # ------------------------------------------------------------ testi

    async def _scrivi(self, richieste, seme):
        """richieste = {nome: Richiesta} -> {nome: inglese oppure None}. Se il modello non ce la fa si usa l'idea com'e'."""
        esiti, da_fare, rifiutati = {}, dict(richieste), set()
        try:
            for giro, temperatura in enumerate((0.7, 0.4)):
                if not da_fare:
                    break
                rifiutati = set()
                grafo = flussi.scrivi({n: (r.istruzioni, r.domanda, r.massimo * 3) for n, r in da_fare.items()},
                                      seme + giro, temperatura)
                try:
                    uscite = await self._motore(grafo, None)
                except m.PocaMemoria:  # adesso il motore riparte pulito: una seconda occasione, poi ci si ferma
                    if giro:
                        raise
                    continue
                for n, r in list(da_fare.items()):
                    testo, perche = frasi.controlla(r.idea, m.testo_prodotto(uscite, n), r.minimo, r.massimo, r.fedele,
                                                    r.camera)
                    if testo and frasi.vietato(testo):  # puo' averlo aggiunto il modello: una seconda possibilita' si da'
                        testo, perche = None, "rifiuto"
                    if testo:
                        esiti[n] = testo
                        del da_fare[n]
                    else:
                        if perche == "rifiuto" and not n.startswith("suono"):  # un suono mancato non ferma il video
                            rifiutati.add(n)
                        registra(f"testo «{n}» scartato: {perche}")
        except (m.PocaMemoria, m.Caduto):
            raise
        except Problema as e:
            registra(f"testi non scritti: {e}")
        if rifiutati:  # ha detto di no anche la seconda volta
            raise NonAdatta("Il programma non può creare questa idea. Prova a scriverla con altre parole.")
        return {n: esiti.get(n) for n in richieste}

    @staticmethod
    def _richiesta(l, nome):
        """La domanda per il modello linguistico: che cosa scrivere e con quali regole."""
        cosa, s = re.match(r"([a-z]+)(\d*)", nome).groups()
        s = l["scene"][int(s)] if s else l
        if cosa == "foto":
            return frasi.richiesta_foto(s["idea"], l.get("luce"), s.get("camera"), s.get("effetto"), l["tipo"] != "foto")
        if cosa == "moto":
            return frasi.richiesta_moto(s["idea"], s.get("camera"))
        if cosa == "ritocco":
            return frasi.richiesta_ritocco(l["idea"])
        return frasi.richiesta_suono(l.get("testo_suono") or f"{l.get('prima', '')} {l['idea']}".strip())

    async def _testi(self, l):
        """Traduce e arricchisce l'idea. Se non riesce si usa l'idea com'e': il lavoro va avanti comunque."""
        if pronta := _idea_pronta(l):
            foto = l["tipo"] == "foto" and pronta.get("ferma") or pronta["foto"]  # un'immagine mostra il momento piu' bello
            l.setdefault("testi", {}).update(foto=foto, moto=pronta["moto"])
        mancano = self._testi_mancanti(l)
        if not mancano:
            return
        if PROVA or impostazione("traduci") == "no":
            scritti = {}
        else:
            with self.avanzamento.passo("testi", "Scrivo le scene" if l["tipo"] == "storia" else "Leggo la richiesta"
                                        if l["tipo"] == "ritocco" else "Scrivo la scena", len(mancano)):
                await self.motore.pronto(self._annullato)  # se non parte ci si ferma qui: l'idea non prende il posto dei testi
                try:
                    scritti = await self._scrivi({n: self._richiesta(l, n) for n in mancano}, l["seme"])
                    ricorda("senza_testi", 0, 0)
                except (m.PocaMemoria, m.Caduto) as e:
                    # La prima volta ci si ferma: basta chiudere gli altri programmi e viene molto meglio. Se succede ancora
                    # si va avanti lo stesso: un PC che non ce la fa mai altrimenti non creerebbe niente.
                    if not ricordo("senza_testi", 0):
                        ricorda("senza_testi", 1, 7)
                        raise
                    scritti = {}
                    registra(f"testi non scritti: {e}")
                    self._nota(l, "Ho usato le tue parole così come sono, perché la memoria non è bastata per arricchirle. "
                                  "Per riprovarci chiudi gli altri programmi e tocca «Rifai diverso».")
        for n in mancano:
            if n[-1].isdigit():
                s = l["scene"][int(n[4:])]
                s.setdefault("testi", {})[n[:4]] = scritti.get(n) or s["idea"]
            else:
                l.setdefault("testi", {})[n] = scritti.get(n) or n == "suono" and l.get("testo_suono") or l["idea"]
        self.salva()

    # ------------------------------------------------------------ immagine di partenza e movimento

    async def _scena(self, l, s, nome, riferimento=None):
        """L'immagine di partenza del video. Con un riferimento tiene lo stesso personaggio."""
        misura, descrizione = flussi.MISURE_SCENA[l["formato"]], s["testi"]["foto"]
        if descrizione == s["idea"]:  # senza il modello linguistico almeno l'inquadratura di partenza va detta
            descrizione = f"{preset.vista_en(s.get('camera'), s.get('effetto'))}. {descrizione}".lstrip(". ")
        testo = frasi.per_foto(descrizione, l.get("stile"), l.get("luce"), s["idea"])
        with self.avanzamento.passo("scena:stesso" if riferimento else "scena", "Creo l'immagine"):
            if PROVA:
                grafo = flussi.finto("foto", misura, 1, l["seme"])
            elif riferimento:
                rif = prepara_foto(riferimento, None, nome + "-rif.png")
                grafo = flussi.ritocco("Use the same main character as in the reference image, with the same face, "
                                       "body, colors and clothes, in a completely new scene. " + testo,
                                       misura, l["seme"], [rif])
            else:
                grafo = flussi.foto(testo, misura, l["seme"])
            s["scena"] = archivia(await self._motore(grafo), ALTRO, nome + "-scena")
        self.salva()

    async def _anima(self, l, s, immagine, finale=None, segue=None, forma=None):
        """Da' movimento a un'immagine; se la memoria non basta prova una misura piu' piccola.

        forma = (larghezza, altezza) da rispettare al posto del formato: quella della foto o del video da allungare.
        segue = il video da allungare: qui i bordi non si tagliano neanche di poco, altrimenti la giunta si vedrebbe.
        """
        nome = l.get("motore", "veloce")
        motore = flussi.MOTORI[nome]
        misure, n = flussi.MISURE_VIDEO[nome][l["formato"]], flussi.fotogrammi(nome, l.get("secondi", "5"))
        testo = frasi.per_video(s["testi"]["moto"], l.get("stile"), s.get("camera"), s.get("effetto"))
        speciale = next((e for e in (s.get("effetto"), s.get("camera")) if e in catalogo.EFFETTI_EXTRA), None)
        if speciale and nome == "massima" and catalogo.installato("effetti"):
            testo = f"{flussi.parola_speciale(speciale)}. {testo}"
        else:
            speciale = None
        i = partenza = min(self._gradino(nome), len(misure) - 1)
        # L'ultimo passaggio a riquadri piccoli vuole meno memoria e piu' tempo.
        gia = piccoli = bool(ricordo(f"riquadri_{nome}", 0))
        pronta = fine = da = None
        while True:
            w, h = flussi.misura_come(nome, misure[i], forma) if forma else misure[i]
            if pronta != (w, h):  # con un file nuovo il motore rifarebbe tutto, anche i passaggi gia' riusciti
                if segue and motore.coda > 1:
                    foto = "inizio.mp4"
                    await montaggio.coda(segue, INGRESSO / foto, (w, h), motore.fps, motore.coda, self._annullato)
                else:
                    foto = prepara_foto(trova_file(immagine), (w, h), "inizio.png", intera=bool(segue))
                fine = prepara_foto(trova_file(finale), (w, h), "fine.png") if finale else None
                pronta, da = (w, h), orologio()
            if PROVA:
                totale, fps = flussi.risultato(nome, l.get("secondi", "5"))
                grafo = flussi.finto("video", (w, h), totale, l["seme"], fps, nome == "sonoro")
            else:
                grafo = flussi.video(nome, testo, (w, h), n, l["seme"], foto, fine, speciale, piccoli)
            try:
                with self.avanzamento.passo(f"video:{nome}:{w}x{h}:{n}", "Do movimento", da=da):
                    fatto = await self._motore(grafo, tieni=not piccoli)
            except m.PocaMemoria as e:
                if e.nodo != "dec" or piccoli:  # nell'ultimo passaggio bastano riquadri piu' piccoli: la misura resta quella
                    i += 1
                    if i == len(misure):
                        raise
                piccoli = True
                registra(f"poca memoria con {w}x{h} nel passaggio {e.nodo}: riprovo con {misure[i]} a riquadri piccoli")
                continue
            if piccoli and not gia:  # solo quando e' servito: tra una settimana si riprova con quelli grandi
                ricorda(f"riquadri_{nome}", 1, 7)
            if i > partenza:  # si ricorda solo se e' servito, e solo per due ore: magari era un gioco aperto
                ricorda(f"misura_{nome}", i, 2 / 24)
            if i > self._misura_iniziale(nome):
                self._nota(l, "Il PC aveva poca memoria libera, quindi questo video è più piccolo del solito. Chiudi giochi "
                              "e altri programmi, poi tocca «Rifai diverso».")
            return fatto

    @staticmethod
    def _misura_iniziale(nome):
        """Il gradino da cui partire su questo PC quando va tutto bene."""
        return 1 if nome == "sonoro" or nome == "massima" and sistema.ram_gb() < 28 else 0

    def _gradino(self, nome):
        return max(self._misura_iniziale(nome), ricordo(f"misura_{nome}", 0))

    def _clip_fatta(self, l, i):
        """Un pezzo finito prima di un'interruzione non si rifa'."""
        fatte = l.setdefault("clip", [])
        if i < len(fatte) and trova_file(fatte[i]).exists():
            return True
        del fatte[i:]
        return False

    # ------------------------------------------------------------ suono, 4K e salvataggio

    async def _finisci_video(self, l, video):
        """Audio e 4K richiesti insieme al video. Se non riescono, o vengono fermati, il video si salva lo stesso."""
        cartella = montaggio.cartella_lavoro()
        for chiave, fai, che_cosa, tasto in (("suono", self._aggiungi_suono, "l'audio", "Aggiungi audio"),
                                             ("quattrok", self._porta_in_4k, "il 4K", "Porta in 4K")):
            self.salvo = chiave  # da qui il video non si perde piu': resta da fare questo
            if not l.get(chiave):
                continue
            dest = cartella / f"{chiave}.mp4"
            try:
                await fai(l, video, dest)
                video = dest
                continue
            except Annullato:
                self._nota(l, f"Hai fermato {che_cosa}: il video è salvo lo stesso.")
                for k in ("suono", "quattrok") if chiave == "suono" else ("quattrok",):
                    l.pop(k, None)
            except Exception as e:
                if not isinstance(e, Problema):
                    registra(f"{chiave} non riuscito: {e!r}\n{sistema.traccia()}")
                perche = re.sub(r"(, poi| e) tocca «Riprova»| e riprova", "", str(e)) if isinstance(e, Problema) else \
                    "c'è stato un errore, forse il disco è pieno."
                self._nota(l, f"Il video è pronto, ma {che_cosa} non è riuscito: {perche} Per riprovare tocca «{tasto}».")
                del l[chiave]
            # Se il disco e' pieno lo spazio serve subito.
            for f in (dest, *(ALTRO.glob(f"{l['id']}-4k*.mp4") if chiave == "quattrok" else ())):
                with contextlib.suppress(OSError):
                    f.unlink(missing_ok=True)
        await self._registra_video(l, video)

    async def _registra_video(self, l, video):
        await self._scheda_video(l, archivia(video, CREAZIONI, nome_leggibile(l)))

    @staticmethod
    async def _scheda_video(l, nome):
        d = await asyncio.to_thread(montaggio.leggi, CREAZIONI / nome)
        await montaggio.copertina(CREAZIONI / nome, ALTRO / (l["id"] + ".jpg"))
        l |= {"file": nome, "misura": [d["w"], d["h"]], "fps": d["fps"], "durata_video": d["secondi"], "audio": d["audio"],
              "formato": montaggio.formato_di(d["w"], d["h"]), "miniatura": l["id"] + ".jpg"}

    @staticmethod
    def _registra_foto(l, origine):
        nome = archivia(origine, CREAZIONI, nome_leggibile(l))
        with Image.open(CREAZIONI / nome) as im:
            l |= {"file": nome, "misura": list(im.size), "formato": montaggio.formato_di(*im.size),
                  "miniatura": l["id"] + ".jpg"}
            mini = im.convert("RGB")
            mini.thumbnail((720, 720), Image.LANCZOS)
            mini.save(ALTRO / l["miniatura"], quality=88)

    async def _aggiungi_suono(self, l, video, dest):
        scelta = l["suono"]
        musica = scelta.startswith("musica")
        testo = preset.suono_en(scelta) if scelta != "auto" else l["testi"]["suono"]
        secondi = (await asyncio.to_thread(montaggio.leggi, video))["secondi"]
        with self.avanzamento.passo("suono", "Creo la musica" if musica else "Creo i suoni"):
            grafo = (flussi.finto("suono", fotogrammi=round(secondi) + 1) if PROVA else
                     flussi.suono(testo, secondi + 5, l["seme"], musica))  # la coda si spegne piano: si taglia via
            audio = await self._motore(grafo)
            await montaggio.metti_audio(video, audio, dest, self._annullato)

    async def _porta_in_4k(self, l, origine, dest):
        d = None if origine.suffix.lower() == ".png" else await asyncio.to_thread(montaggio.leggi, origine)
        fps, secondi = (montaggio.velocita([d]), d["secondi"]) if d else (None, 0)
        nota = ""  # si scrive solo se alla fine il 4K c'e' davvero
        if self._metodo_4k() == "nuovo":
            try:
                passo, quanti = self._passo_4k(secondi, "nuovo")
                with self.avanzamento.passo(passo, "Porto in 4K", quanti):
                    await self._4k_nuovo(l, origine, dest, fps)
                if ricordo("quattrok_no", 0):
                    ricorda("quattrok_no", 0, 0)
                return
            except (m.PocaMemoria, m.Caduto, TroppoLento) as e:
                ricorda("quattrok_no", ricordo("quattrok_no", 0) + 1, 7)  # dopo due di fila si smette di provarci
                nota = "Questo 4K è fatto con il metodo semplice, perché la scheda video era occupata o senza memoria. " + (
                    "Per averlo più bello chiudi gli altri programmi e tocca «Rifai diverso»." if l["tipo"] == "4k" else
                    "La prossima volta chiudi prima gli altri programmi: viene più bello.")
                registra(repr(e))
        elif self._metodo_4k() == "ripiego":
            nota = "Questo 4K è fatto con il metodo semplice, perché le ultime due volte quello migliore non è riuscito." + (
                " Per riprovarci chiudi gli altri programmi e tocca «Rifai diverso»." if l["tipo"] == "4k" else "")
        await self.motore.libera()
        passo, quanti = self._passo_4k(secondi, "classico")
        with self.avanzamento.passo(passo, "Porto in 4K", quanti):
            await montaggio.ingrandisci_classico(origine, dest, fps, l.get("stile") in ("anime", "fumetto"),
                                                 self._quota, self._annullato)
        if nota:
            self._nota(l, nota)

    def _quota(self, q):
        self.avanzamento.quota = max(self.avanzamento.quota, q)

    async def _4k_nuovo(self, l, origine, dest, fps):
        cartella = montaggio.cartella_lavoro()
        if fps is None:
            fermo = cartella / "fermo.mp4"
            await montaggio.video_da_foto(origine, fermo, self._annullato)
            pezzi, totale = [(fermo, 0)], montaggio.PEZZO
        else:
            pezzi, totale = await montaggio.taglia_per_4k(origine, fps, cartella, self._annullato)
        grandi = []
        for i, (p, _) in enumerate(pezzi):
            self.avanzamento.pezzo(i, len(pezzi), 0.9)
            grande = ALTRO / f"{l['id']}-4k{i:03d}.mp4"
            if not grande.exists():  # quelli fatti prima di un'interruzione sono ancora buoni
                nome = f"piccolo{i:03d}.mp4"
                shutil.move(p, INGRESSO / nome)
                shutil.move(await self._pezzo_4k(l, nome, fps), grande)
                self._pezzo_fatto(l)
            grandi.append(grande)
        if fps is None:
            await montaggio.finisci_foto_4k(grandi[0], origine, dest, self._annullato)
        else:
            await self.motore.libera()  # cucire i pezzi in 4K vuole molta memoria
            await montaggio.ricuci_4k(grandi, [x for _, x in pezzi], totale, fps, origine, dest, cartella, self._annullato)
        for g in grandi:
            g.unlink(missing_ok=True)

    async def _pezzo_4k(self, l, nome, fps):
        grafo = (flussi.finto("video", (96, 54), montaggio.PEZZO, l["seme"], fps or 30) if PROVA else
                 flussi.ingrandisci(nome, l["seme"]))
        try:
            return await self._motore(grafo, limite=LIMITE_PEZZO_4K)
        except m.PocaMemoria:  # magari un altro programma teneva occupata la scheda: una seconda occasione
            await asyncio.to_thread(self.motore.chiudi)
            return await self._motore(grafo, limite=LIMITE_PEZZO_4K)

    # ------------------------------------------------------------ tipi di lavoro

    async def _fai_foto(self, l):
        await self._testi(l)
        testo = frasi.per_foto(l["testi"]["foto"], l.get("stile"), l.get("luce"), l["idea"])
        misura = flussi.MISURE_FOTO[l["formato"]]
        with self.avanzamento.passo("foto", "Creo l'immagine"):
            fatta = await self._motore(flussi.finto("foto", misura, 1, l["seme"]) if PROVA else
                                       flussi.foto(testo, misura, l["seme"]))
        self._registra_foto(l, fatta)

    async def _fai_ritocco(self, l):
        """Cambia una foto con le parole, oppure ne combina piu' di una."""
        await self._testi(l)
        nomi = [l["foto"], *l.get("altre", [])]
        pronte = [prepara_foto(trova_file(n), None, f"foto{i}.png") for i, n in enumerate(nomi)]
        with Image.open(INGRESSO / pronte[0]) as im:
            misura = im.size
        with self.avanzamento.passo("ritocco", "Modifico la foto"):
            fatta = await self._motore(flussi.finto("foto", misura, 1, l["seme"]) if PROVA else
                                       flussi.ritocco(l["testi"]["ritocco"], misura, l["seme"], pronte))
        self._registra_foto(l, fatta)

    async def _fai_video(self, l):
        await self._testi(l)
        if not self._clip_fatta(l, 0):
            if not l.get("foto") and not (l.get("scena") and trova_file(l["scena"]).exists()):
                await self._scena(l, l, l["id"])
            forma = misura_foto(l["foto"]) if l.get("intera") else None
            if forma and not 0.5 <= forma[0] / forma[1] <= 2:  # panorami e strisce: il motore non arriva a tanto
                forma = (2, 1) if forma[0] > forma[1] else (1, 2)
            fatto = await self._anima(l, l, l.get("foto") or l["scena"], l.get("foto_fine"), forma=forma)
            l["clip"].append(archivia(fatto, ALTRO, l["id"] + "-clip"))
            self._pezzo_fatto(l)
        await self._finisci_video(l, trova_file(l["clip"][0]))

    async def _fai_allunga(self, l):
        """Riparte da dove finisce il video e attacca il nuovo pezzo in fondo."""
        await self._testi(l)
        origine, cartella = trova_file(l["origine_file"]), montaggio.cartella_lavoro()
        prima = await asyncio.to_thread(montaggio.leggi, origine)
        if not self._clip_fatta(l, 0):
            ultimo = cartella / "ultimo.png"
            await montaggio.ultimo_fotogramma(origine, ultimo, self._annullato)
            l["scena"] = archivia(ultimo, ALTRO, l["id"] + "-scena")
            fatto = await self._anima(l, l, l["scena"], segue=origine, forma=(prima["w"], prima["h"]))
            fatto = await montaggio.raddrizza(fatto, cartella / "dritto.mp4", (prima["w"], prima["h"]), self._annullato)
            l["clip"].append(archivia(fatto, ALTRO, l["id"] + "-clip"))
            self._pezzo_fatto(l)
        nuovo = trova_file(l["clip"][0])
        if self._da_rifinire(l):
            try:
                await self._porta_in_4k(l, nuovo, cartella / "rifinito.mp4")
                archivia(cartella / "rifinito.mp4", ALTRO, nuovo.stem)
                l["rifinito"] = True
                self._pezzo_fatto(l)
            except Problema as e:
                self._nota(l, f"La parte nuova è un po' meno definita: {e}")
        fps = montaggio.velocita([prima])  # comanda l'originale: cambiargli velocita' lo farebbe andare a scatti
        motore, intero = flussi.MOTORI[l.get("motore", "veloce")], cartella / "intero.mp4"
        with self.avanzamento.passo("unisci", "Unisco i pezzi"):
            # Il pezzo nuovo comincia con gli ultimi fotogrammi di quello vecchio: si sfuma da uno all'altro proprio li'.
            # La misura resta quella dell'originale: non deve perdere qualita'.
            await montaggio.unisci([origine, nuovo], intero, (prima["w"], prima["h"]), fps, self._annullato,
                                   dissolvenza=(motore.coda - 1) / motore.fps + 1 / fps)
        await self._finisci_video(l, intero)

    async def _fai_storia(self, l):
        """Piu' scene di fila. Ogni scena finita resta salvata: dopo un'interruzione si riparte da li'."""
        await self._testi(l)
        scene = l["scene"]
        for i, s in enumerate(scene):
            if self._clip_fatta(l, i):
                continue
            nome = f"{l['id']}-{i + 1}"
            if not (s.get("scena") and trova_file(s["scena"]).exists()):
                primo = l.get("foto") or (scene[0]["scena"] if i else None)
                await self._scena(l, s, nome, trova_file(primo) if primo and self._stesso(l) else None)
                if i == 0:
                    l["scena"] = s["scena"]
            l["clip"].append(archivia(await self._anima(l, s, s["scena"]), ALTRO, nome + "-clip"))
            self._pezzo_fatto(l)
        pezzi = [trova_file(c) for c in l["clip"]]
        dati = [await asyncio.to_thread(montaggio.leggi, p) for p in pezzi]
        intero = montaggio.cartella_lavoro() / "storia.mp4"
        with self.avanzamento.passo("unisci", "Monto la storia"):
            await montaggio.unisci(pezzi, intero, (dati[0]["w"], dati[0]["h"]), montaggio.velocita(dati), self._annullato,
                                   dissolvenza=0.4 if l.get("dissolvenza") else 0)
        await self._finisci_video(l, intero)

    async def _fai_copione(self, l):
        """Divide un'idea in scene: le vede e le corregge chi usa l'app, prima di partire."""
        if PROVA:
            l["scene"] = [f"{l['idea']}, scena {i + 1}." for i in range(l["quante"])]
            return
        with self.avanzamento.passo("testi:scene", "Divido l'idea in scene"):
            for giro in range(2):
                grafo = flussi.scrivi({"scene": (frasi.SISTEMA_STORIA % l["quante"], frasi.domanda(l["idea"]), 500)},
                                      l["seme"] + giro)
                trovate = frasi.scene(m.testo_prodotto(await self._motore(grafo, None), "scene"), l["quante"], giro == 1)
                if trovate and not any(map(frasi.vietato, trovate)):
                    l["scene"] = trovate
                    return
        raise Problema("Non sono riuscito a dividere l'idea. Scrivi tu le scene, una per una.")

    async def _fai_quattrok(self, l):
        origine = trova_file(l["origine_file"])
        dest = montaggio.cartella_lavoro() / ("grande" + origine.suffix)
        await self._porta_in_4k(l, origine, dest)
        if origine.suffix == ".png":
            self._registra_foto(l, dest)
        else:
            await self._registra_video(l, dest)

    async def _fai_suono(self, l):
        await self._testi(l)
        dest = montaggio.cartella_lavoro() / "audio.mp4"
        await self._aggiungi_suono(l, trova_file(l["origine_file"]), dest)
        await self._registra_video(l, dest)

    async def _fai_unisci(self, l):
        pezzi = [trova_file(p) for p in l["pezzi"]]
        dati = [await asyncio.to_thread(montaggio.leggi, p) for p in pezzi]
        forma = montaggio.formato_di(dati[0]["w"], dati[0]["h"])
        grande = max((d for d in dati if montaggio.formato_di(d["w"], d["h"]) == forma), key=lambda d: d["w"])
        dest = montaggio.cartella_lavoro() / "unito.mp4"
        with self.avanzamento.passo("unisci", "Unisco i video"):
            await montaggio.unisci(pezzi, dest, (grande["w"], grande["h"]), montaggio.velocita(dati), self._annullato,
                                   dissolvenza=0.4 if l.get("dissolvenza") else 0)
        await self._registra_video(l, dest)


def _idea_pronta(l):
    """I testi gia' pronti valgono solo se idea, camera, effetto e luce sono ancora i suoi."""
    p = preset.idea_pronta(l.get("pronta"))
    uguale = p and all(l.get(k, "") == p[k] for k in (("idea", "camera", "effetto") if l["tipo"] == "video" else ("idea",)))
    return p if uguale and not l.get("foto") and not l.get("luce") else None


# ---------------------------------------------------------------- file

def trova_file(nome):
    """I risultati stanno in «creazioni»; foto caricate, copertine e pezzi in «creazioni/altro»."""
    p = CREAZIONI / nome
    return p if p.exists() else ALTRO / nome


def misura_foto(nome):
    with Image.open(trova_file(nome)) as im:
        return im.size


def _cancella(p):
    for _ in range(15):  # Windows non cancella un file mentre qualcuno lo sta guardando
        try:
            return p.unlink(missing_ok=True)
        except PermissionError:
            time.sleep(0.2)
    raise Problema("Il file è ancora aperto su un altro telefono o computer: chiudilo e riprova.")


def nome_leggibile(l):
    parole = re.sub(r"[^\w]+", " ", l.get("idea", ""), flags=re.A).split()
    return "-".join([*(p.lower() for p in parole[:5]), *(["4k"] if l["tipo"] == "4k" or l.get("quattrok") else []),
                     l["id"][:5]])


def archivia(origine, cartella, nome):
    dest = cartella / (nome + origine.suffix)
    cartella.mkdir(parents=True, exist_ok=True)
    shutil.move(origine, dest)
    return dest.name


def prepara_foto(origine, misura, nome, intera=False):
    """Copia una foto dove la legge il motore: riempie la misura, oppure circa 1 megapixel a multipli di 16.

    intera: non si taglia nulla, a costo di stirarla di un paio di punti su cento.
    """
    INGRESSO.mkdir(parents=True, exist_ok=True)
    with Image.open(origine) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        if misura is None:
            k = min(1.4, (1024 * 1024 / (im.width * im.height)) ** 0.5)
            misura = tuple(max(256, round(x * k / 16) * 16) for x in im.size)
        (im.resize(misura, Image.LANCZOS) if intera else ImageOps.fit(im, misura, Image.LANCZOS)).save(INGRESSO / nome)
    return nome
