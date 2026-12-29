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
    registra, scrivi_json

ARCHIVIO = ALTRO / "archivio.json"
TEMPI = MOTORE / "tempi.json"
FINITI = ("fatto", "errore", "annullato")
RIPOSO = 600            # secondi senza lavori prima di spegnere il motore e liberare la scheda
LIMITE_PEZZO_4K = 600   # se un pezzo ci mette di piu', su questo PC conviene l'altro metodo
# Se il motore si chiude da solo si riprova con piu' cautela; si ricorda il livello che funziona.
PRUDENZA = ([], ["--disable-pinned-memory"],
            ["--disable-pinned-memory", "--disable-fast-disk", "--disable-comfy-compiler"],
            ["--disable-pinned-memory", "--disable-fast-disk", "--disable-comfy-compiler", "--disable-dynamic-vram"])
# Quanto pesa ogni passaggio finche' non si conoscono i tempi veri di questo PC.
_PESI = {"testi": 1, "scena": 2, "foto": 2, "ritocco": 2, "video": 8, "4k": 12, "suono": 1, "unisci": 0.5}
# A che punto e' un passaggio quando il motore lavora su un certo nodo: (inizio, fine).
_NODI = {"ks": (0.2, 0.8), "ks1": (0.1, 0.45), "ks2": (0.45, 0.85), "dec": (0.85, 0.95), "inter": (0.95, 1)}


class TroppoLento(Problema):
    pass


def nuovo_seme():
    return random.randrange(2**31)


class Avanzamento:
    """Unisce i passaggi in una sola barra e impara quanto durano davvero su questo PC."""

    def __init__(self, passi):
        self.tempi = leggi_json(TEMPI, {})
        self.passi = list(passi)
        self.fatti = 0
        self.etichetta = ""
        self.inizio = None
        self.quota = 0

    def _peso(self, chiave):
        return self.tempi.get(chiave) or _PESI[chiave.split(":")[0]] * 20

    @contextlib.contextmanager
    def passo(self, chiave, etichetta, impara=True):
        if self.fatti < len(self.passi):
            self.passi[self.fatti] = chiave  # la misura vera puo' essere diversa da quella prevista
        else:
            self.passi.append(chiave)
        self.etichetta, self.inizio, self.quota = etichetta, time.monotonic(), 0
        yield
        durata = time.monotonic() - self.inizio
        if impara:
            prima = self.tempi.get(chiave)
            self.tempi = leggi_json(TEMPI, {})
            self.tempi[chiave] = round(durata if prima is None else prima * 0.5 + durata * 0.5, 1)
            scrivi_json(TEMPI, self.tempi)
        self.fatti += 1
        self.inizio = None

    def dal_motore(self, nodo, quota):
        a, b = _NODI.get(nodo, (0, 0))
        self.quota = max(self.quota, a + (b - a) * quota)

    def misura(self):
        """(quanto e' fatto da 0 a 1, secondi che mancano oppure None se non si sa ancora)."""
        pesi = [self._peso(c) for c in self.passi]
        fatto = sum(pesi[:self.fatti])
        restano = None
        if self.inizio is not None and self.fatti < len(pesi):
            passati, previsto = time.monotonic() - self.inizio, self.tempi.get(self.passi[self.fatti])
            quota = min(0.97, max(self.quota, passati / previsto)) if previsto else self.quota
            fatto += pesi[self.fatti] * quota
            if all(c in self.tempi for c in self.passi[self.fatti:]):
                restano = round(max(5, previsto - passati) + sum(pesi[self.fatti + 1:]))
        return round(min(0.99, fatto / (sum(pesi) or 1)), 3), restano


class Lavori:
    def __init__(self, motore):
        self.motore = motore
        self.livello = min(int(impostazione("prudenza") or 0), len(PRUDENZA) - 1)
        self.opzioni_base = list(motore.opzioni)
        motore.opzioni = self.opzioni_base + PRUDENZA[self.livello]
        self.elenco = leggi_json(ARCHIVIO, [])
        self.versione = 1
        self.attivo = self.avanzamento = None
        self.anteprima, self.numero_anteprima = None, 0
        self.da_annullare = set()
        self.sveglia = asyncio.Event()
        for l in self.elenco:
            if l["stato"] == "in corso":  # il programma e' stato chiuso a meta': si riprova una volta da solo
                l["tentativi"] = l.get("tentativi", 0) + 1
                l["stato"] = "in coda" if l["tentativi"] <= 1 else "errore"
                if l["stato"] == "errore":
                    l["errore"] = "Il programma si è chiuso due volte durante questo lavoro."
        if any(l["stato"] == "in coda" for l in self.elenco):
            self.sveglia.set()

    # ------------------------------------------------------------ archivio

    def salva(self):
        self.versione += 1
        scrivi_json(ARCHIVIO, self.elenco)

    def trova(self, id_):
        return next((l for l in self.elenco if l["id"] == id_), None)

    def aggiungi(self, tipo, **campi):
        l = {"id": uuid.uuid4().hex[:12], "tipo": tipo, "stato": "in coda", "creato": round(time.time()),
             "seme": nuovo_seme(), **{k: v for k, v in campi.items() if v not in (None, "", False)}}
        self.elenco.append(l)
        self.salva()
        self.sveglia.set()
        return l

    def pubblico(self, l):
        r = {k: v for k, v in l.items() if k not in ("seme", "tentativi")}
        if l is self.attivo and self.avanzamento:
            r["avanzamento"], r["restano"] = self.avanzamento.misura()
            r["passo"] = self.avanzamento.etichetta
            r["anteprima"] = self.numero_anteprima
        return r

    def annulla(self, l):
        if l["stato"] == "in coda":
            l["stato"] = "annullato"
            self.salva()
        elif l["stato"] == "in corso":
            self.da_annullare.add(l["id"])

    def in_uso(self, l):
        """Un lavoro non finito sta usando questo file?"""
        suoi = {l.get("file"), l.get("scena")} - {None}
        return any(x["stato"] not in FINITI and x is not l and (
            suoi & {x.get("foto"), x.get("foto_fine"), x.get("origine_file"), *x.get("altre", []), *x.get("pezzi", [])})
            for x in self.elenco)

    def elimina(self, l):
        self.elenco.remove(l)
        usati = {v for x in self.elenco for v in (x.get("file"), x.get("scena"), x.get("miniatura"), x.get("foto"),
                                                  x.get("foto_fine"), *x.get("altre", []))}
        for nome in {l.get("file"), l.get("scena"), l.get("miniatura"), *l.get("clip", [])} - usati - {None}:
            trova_file(nome).unlink(missing_ok=True)
        self.salva()

    # ------------------------------------------------------------ ciclo

    async def ciclo(self):
        while True:
            l = next((x for x in self.elenco if x["stato"] == "in coda"), None)
            if l is None:
                self.sveglia.clear()
                try:
                    await asyncio.wait_for(self.sveglia.wait(), RIPOSO)
                except asyncio.TimeoutError:
                    await asyncio.to_thread(self.motore.chiudi)
                    await self.sveglia.wait()
                continue
            await self._svolgi(l)

    async def _svolgi(self, l):
        l["stato"], inizio = "in corso", time.monotonic()
        self.attivo, self.anteprima = l, None
        self.avanzamento = Avanzamento(self._previsti(l))
        self.salva()
        sistema.non_dormire(True)
        try:
            if sistema.disco_libero_gb(CREAZIONI) < 3 and not PROVA:
                raise Problema("Il disco è quasi pieno: libera qualche GB e riprova.")
            await getattr(self, "_fai_" + l["tipo"].replace("4k", "quattrok"))(l)
            l["stato"] = "fatto"
            l.pop("errore", None)
        except Annullato:
            l["stato"] = "annullato"
        except Problema as e:
            l["stato"], l["errore"] = "errore", str(e)
        except asyncio.CancelledError:  # il programma si sta chiudendo: il lavoro ripartira' alla riapertura
            raise
        except Exception as e:
            registra(f"errore imprevisto nel lavoro {l['tipo']}: {e!r}\n{sistema.traccia()}")
            l["stato"], l["errore"] = "errore", ("Errore imprevisto. Apri Impostazioni e tocca «Rapporto per "
                                                 "l'assistenza».")
        l["durata"] = round(time.monotonic() - inizio)
        self.da_annullare.discard(l["id"])
        self.attivo = self.avanzamento = None
        sistema.non_dormire(False)
        montaggio.pulisci_lavoro()
        self._pulisci_motore()
        self.salva()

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

    async def _motore(self, grafo, nodo="salva", limite=None):
        """Esegue una ricetta. Se il motore si chiude da solo lo riavvia con piu' prudenza."""
        scade = time.monotonic() + limite if limite else None
        troppo = lambda: scade is not None and time.monotonic() > scade
        while True:
            try:
                uscite = await self.motore.esegui(grafo, self.avanzamento.dal_motore, self._mostra,
                                                  lambda: self._annullato() or troppo())
                return uscite if nodo is None else m.file_prodotto(uscite, nodo)
            except Annullato:
                if not self._annullato() and troppo():
                    raise TroppoLento("Questo passaggio è troppo lento sul tuo PC.") from None
                raise
            except m.Caduto:
                if self.livello + 1 >= len(PRUDENZA):
                    raise
                self.livello += 1
                impostazione("prudenza", self.livello)
                self.motore.opzioni = self.opzioni_base + PRUDENZA[self.livello]
                registra(f"il motore riparte con prudenza {self.livello}")

    # ------------------------------------------------------------ pezzi comuni

    def _previsti(self, l):
        """I passaggi che questo lavoro fara', per disegnare la barra fin dall'inizio."""
        tipo = l["tipo"]
        testi = [] if self._testi_pronti(l) else ["testi"]
        coda = (["suono"] if l.get("suono") else []) + (["4k"] if l.get("quattrok") else [])
        video = f"video:{l.get('motore', 'veloce')}"
        return {
            "foto": testi + ["foto"], "ritocco": ["testi", "ritocco"], "4k": ["4k"], "suono": ["testi", "suono"],
            "unisci": ["unisci"], "copione": ["testi"], "allunga": testi + [video, "unisci"] + coda,
            "video": testi + ([] if l.get("foto") else ["scena"]) + [video] + coda,
            "storia": ["testi"] + ["scena", video] * len(l.get("scene", [])) + ["unisci"] + coda,
        }[tipo]

    @staticmethod
    def _testi_pronti(l):
        return "testi" in l

    async def _scrivi(self, richieste, seme):
        """richieste = {nome: (istruzioni, idea, luce, parole minime, massime)} -> {nome: inglese oppure None}"""
        esiti, da_fare = {}, dict(richieste)
        for giro, temperatura in enumerate((0.7, 0.4)):
            if not da_fare:
                break
            grafo = flussi.scrivi({n: (r[0], frasi.domanda(r[1], r[2]), r[4] * 3) for n, r in da_fare.items()},
                                  seme + giro, temperatura)
            uscite = await self._motore(grafo, None)
            for n, r in list(da_fare.items()):
                testo, perche = frasi.controlla(r[1], m.testo_prodotto(uscite, n), r[3], r[4])
                if testo:
                    esiti[n] = testo
                    del da_fare[n]
                else:
                    registra(f"testo «{n}» scartato: {perche}")
        return {n: esiti.get(n) for n in richieste}

    async def _testi(self, l, cosa):
        """Traduce e arricchisce l'idea. Se non riesce si usa l'idea com'e': il lavoro va avanti comunque."""
        if self._testi_pronti(l):
            return
        idea = l["idea"]
        pronta = preset.idea_pronta(l.get("pronta"))
        if pronta and pronta["idea"] == idea:
            l["testi"] = {"foto": pronta["foto"], "moto": pronta["moto"]}
            cosa = [c for c in cosa if c == "suono"]
        if PROVA or impostazione("traduci") == "no":
            l["testi"] = {**{c: idea for c in cosa}, **l.get("testi", {})}
            return
        if not cosa:
            return
        regole = {"foto": (frasi.SISTEMA_FOTO, idea, preset.luce_en(l.get("luce")), 12, 120),
                  "moto": (frasi.SISTEMA_MOTO, idea, None, 6, 75),
                  "suono": (frasi.SISTEMA_SUONO, idea, None, 4, 40)}
        with self.avanzamento.passo("testi", "Scrivo la scena"):
            scritti = await self._scrivi({c: regole[c] for c in cosa}, l["seme"])
        l["testi"] = {**{c: scritti[c] or idea for c in cosa}, **l.get("testi", {})}
        self.salva()

    async def _scena(self, l, testo, nome, riferimento=None):
        """L'immagine di partenza del video. Con un riferimento tiene lo stesso personaggio."""
        misura = flussi.MISURE_SCENA[l["formato"]]
        with self.avanzamento.passo("scena", "Creo l'immagine"):
            if PROVA:
                grafo = flussi.finto("foto", misura, 1, l["seme"])
            elif riferimento:
                rif = prepara_foto(riferimento, None, nome + "-rif.png")
                grafo = flussi.ritocco("Use the same main character as in the reference image, with the same face, "
                                       "body, colors and clothes, in a completely new scene. " + testo,
                                       misura, l["seme"], [rif])
            else:
                grafo = flussi.foto(testo, misura, l["seme"])
            return archivia(await self._motore(grafo), ALTRO, nome + "-scena")

    async def _anima(self, l, testo, immagine, finale=None, scelta=None):
        """Da' movimento a un'immagine; se la memoria non basta prova una misura piu' piccola."""
        nome_motore = scelta or l.get("motore", "veloce")
        misure = flussi.MISURE_VIDEO[nome_motore][l["formato"]]
        sonoro = nome_motore == "sonoro"
        n = (flussi.DURATE_SONORO if sonoro else flussi.DURATE)[str(l.get("secondi", "5"))]
        chiave = f"misura_{nome_motore}"
        partenza = min(int(impostazione(chiave) or self._misura_iniziale(nome_motore)), len(misure) - 1)
        speciale = next((e for e in (l.get("effetto"), l.get("camera")) if e in catalogo.EFFETTI_EXTRA), None)
        if speciale and nome_motore == "massima" and catalogo.installato("effetti"):
            testo = f"{flussi.parola_speciale(speciale)}. {testo}"
        else:
            speciale = None
        for i in range(partenza, len(misure)):
            w, h = misure[i]
            foto = prepara_foto(trova_file(immagine), (w, h), "inizio.png")
            fine = prepara_foto(trova_file(finale), (w, h), "fine.png") if finale and not sonoro else None
            if PROVA:
                fps = flussi.FPS_SONORO if sonoro else flussi.FPS_FLUIDO
                grafo = flussi.finto("video", (w, h), n if sonoro else flussi.fotogrammi_finali(n), l["seme"], fps, sonoro)
            elif sonoro:
                grafo = flussi.video_sonoro(testo, (w, h), n, l["seme"], foto)
            elif nome_motore == "massima":
                grafo = flussi.video_massimo(testo, (w, h), n, l["seme"], foto, fine, speciale=speciale)
            else:
                grafo = flussi.video_veloce(testo, (w, h), n, l["seme"], foto, fine)
            try:
                with self.avanzamento.passo(f"video:{nome_motore}:{w}x{h}:{n}", "Do movimento"):
                    return await self._motore(grafo)
            except m.PocaMemoria:
                if i + 1 == len(misure):
                    raise
                registra(f"poca memoria con {w}x{h}: scendo di un gradino")
                impostazione(chiave, i + 1)

    @staticmethod
    def _misura_iniziale(nome_motore):
        if nome_motore == "massima" and sistema.ram_gb() < 28:
            return 1
        return 1 if nome_motore == "sonoro" else 0

    async def _finisci_video(self, l, video):
        """Audio e 4K richiesti insieme al video, copertina e scheda del file."""
        cartella = montaggio.cartella_lavoro()
        if l.get("suono"):
            con_audio = cartella / "audio.mp4"
            await self._aggiungi_suono(l, video, con_audio)
            video = con_audio
        if l.get("quattrok"):
            grande = cartella / "grande.mp4"
            await self._porta_in_4k(l, video, grande)
            video = grande
        await self._registra_video(l, video)

    async def _registra_video(self, l, video):
        l["file"] = archivia(video, CREAZIONI, nome_leggibile(l))
        dati = await asyncio.to_thread(montaggio.leggi, CREAZIONI / l["file"])
        l |= {"misura": [dati["w"], dati["h"]], "fps": dati["fps"], "durata_video": dati["secondi"], "audio": dati["audio"],
              "formato": montaggio.formato_di(dati["w"], dati["h"]), "miniatura": l["id"] + ".jpg"}
        await montaggio.copertina(CREAZIONI / l["file"], ALTRO / l["miniatura"])

    def _registra_foto(self, l, origine):
        l["file"] = archivia(origine, CREAZIONI, nome_leggibile(l))
        with Image.open(CREAZIONI / l["file"]) as im:
            l |= {"misura": list(im.size), "formato": montaggio.formato_di(*im.size), "miniatura": l["id"] + ".jpg"}
            mini = im.convert("RGB")
            mini.thumbnail((720, 720), Image.LANCZOS)
            mini.save(ALTRO / l["miniatura"], quality=88)

    async def _aggiungi_suono(self, l, video, dest):
        scelta = l["suono"]
        musica = scelta.startswith("musica")
        if preset.esiste("suono", scelta):
            testo = preset.suono_en(scelta)
        else:
            testo = l.get("testi", {}).get("suono") or l["idea"]
        secondi = (await asyncio.to_thread(montaggio.leggi, video))["secondi"]
        with self.avanzamento.passo("suono", "Creo la musica" if musica else "Creo i suoni"):
            grafo = (flussi.finto("suono", fotogrammi=round(secondi) + 1) if PROVA else
                     flussi.suono(testo, secondi + 1, l["seme"], musica))
            audio = await self._motore(grafo)
            await montaggio.metti_audio(video, audio, dest, self._annullato)

    async def _porta_in_4k(self, l, origine, dest):
        foto = origine.suffix.lower() == ".png"
        if foto:
            with Image.open(origine) as im:
                w, h = im.size
            fps, n = None, 1
        else:
            d = await asyncio.to_thread(montaggio.leggi, origine)
            w, h, n = d["w"], d["h"], d["fotogrammi"]
            fps = 24 if 23 < d["fps"] < 25 else 30
        formato = montaggio.formato_di(w, h)
        misura = flussi.MISURE_4K[formato]
        disegno = l.get("stile") in ("anime", "fumetto")
        if (catalogo.installato("quattrok") or PROVA) and impostazione("metodo_4k") != "classico":
            try:
                with self.avanzamento.passo(f"4k:nuovo:{n // 30}", "Porto in 4K"):
                    return await self._4k_nuovo(l, origine, dest, formato, misura, fps)
            except (m.PocaMemoria, m.Caduto, TroppoLento) as e:
                registra(f"4K con dettagli nuovi non adatto a questo PC ({e!r}): uso il metodo classico")
                impostazione("metodo_4k", "classico")
        await self.motore.libera()
        with self.avanzamento.passo(f"4k:classico:{n // 30}", "Porto in 4K"):
            await montaggio.ingrandisci_classico(origine, dest, misura, fps, disegno, self._quota, self._annullato)

    def _quota(self, q):
        self.avanzamento.quota = q

    async def _4k_nuovo(self, l, origine, dest, formato, misura, fps):
        cartella = montaggio.cartella_lavoro()
        if fps is None:
            fermo = cartella / "fermo.mp4"
            await montaggio.video_da_foto(origine, fermo, montaggio.misura_piccola(formato), self._annullato)
            pezzi, totale = [(fermo, 0)], montaggio.PEZZO
        else:
            pezzi, totale = await montaggio.taglia_per_4k(origine, formato, fps, cartella, self._annullato)
        grandi = []
        for i, (p, _) in enumerate(pezzi):
            nome = f"piccolo{i:03d}.mp4"
            shutil.move(p, INGRESSO / nome)
            grafo = (flussi.finto("video", montaggio.misura_piccola(formato), montaggio.PEZZO, l["seme"], fps or 30) if PROVA else
                     flussi.ingrandisci(nome, l["seme"]))
            fatto = await self._motore(grafo, limite=LIMITE_PEZZO_4K)
            grande = cartella / f"grande{i:03d}.mp4"
            shutil.move(fatto, grande)
            grandi.append(grande)
            self._quota((i + 1) / len(pezzi) * 0.9)
        if fps is None:
            return await montaggio.adatta_foto_4k(grandi[0], dest, misura, self._annullato)
        await montaggio.ricuci_4k(grandi, [x for _, x in pezzi], totale, misura, fps, origine, dest, self._annullato)

    # ------------------------------------------------------------ tipi di lavoro

    async def _fai_foto(self, l):
        await self._testi(l, ["foto"])
        testo = frasi.per_foto(l["testi"]["foto"], l.get("stile"), l.get("luce"))
        misura = flussi.MISURE_FOTO[l["formato"]]
        with self.avanzamento.passo("foto", "Creo l'immagine"):
            fatta = await self._motore(flussi.finto("foto", misura, 1, l["seme"]) if PROVA else
                                       flussi.foto(testo, misura, l["seme"]))
        self._registra_foto(l, fatta)

    async def _fai_ritocco(self, l):
        """Cambia una foto con le parole, oppure ne combina piu' di una."""
        nomi = [l["foto"], *l.get("altre", [])]
        testo = l["idea"]
        if not PROVA and impostazione("traduci") != "no":
            with self.avanzamento.passo("testi", "Leggo la richiesta"):
                scritti = await self._scrivi({"ritocco": (frasi.SISTEMA_RITOCCO, l["idea"], None, 3, 70)}, l["seme"])
            testo = scritti["ritocco"] or testo
        pronte = [prepara_foto(trova_file(n), None, f"foto{i}.png") for i, n in enumerate(nomi)]
        with Image.open(INGRESSO / pronte[0]) as im:
            misura = im.size
        with self.avanzamento.passo("ritocco", "Modifico la foto"):
            fatta = await self._motore(flussi.finto("foto", misura, 1, l["seme"]) if PROVA else
                                       flussi.ritocco(testo, misura, l["seme"], pronte))
        self._registra_foto(l, fatta)

    async def _fai_video(self, l):
        cosa = (["foto"] if not l.get("foto") else []) + ["moto"]
        await self._testi(l, cosa + (["suono"] if l.get("suono") == "auto" else []))
        if not l.get("foto") and not (l.get("scena") and trova_file(l["scena"]).exists()):
            l["scena"] = await self._scena(l, frasi.per_foto(l["testi"]["foto"], l.get("stile"), l.get("luce")), l["id"])
            self.salva()
        testo = frasi.per_video(l["testi"]["moto"], l.get("stile"), l.get("camera"), l.get("effetto"))
        await self._finisci_video(l, await self._anima(l, testo, l.get("foto") or l["scena"], l.get("foto_fine")))

    async def _fai_allunga(self, l):
        """Riparte dall'ultimo fotogramma e attacca il nuovo pezzo in fondo."""
        await self._testi(l, ["moto"] + (["suono"] if l.get("suono") == "auto" else []))
        origine = trova_file(l["origine_file"])
        ultimo = montaggio.cartella_lavoro() / "ultimo.png"
        await montaggio.ultimo_fotogramma(origine, ultimo, self._annullato)
        l["scena"] = archivia(ultimo, ALTRO, l["id"] + "-scena")
        testo = frasi.per_video(l["testi"]["moto"], l.get("stile"), l.get("camera"), l.get("effetto"))
        nuovo = await self._anima(l, testo, l["scena"])
        d = await asyncio.to_thread(montaggio.leggi, origine)
        intero = montaggio.cartella_lavoro() / "intero.mp4"
        with self.avanzamento.passo("unisci", "Unisco i pezzi"):
            # Se l'originale e' piu' grande si tiene la sua misura: non deve perdere qualita'.
            await montaggio.unisci([origine, nuovo], intero, (d["w"], d["h"]), 24 if 23 < d["fps"] < 25 else 30,
                                   self._annullato, togli_primo=True)
        await self._finisci_video(l, intero)

    async def _fai_storia(self, l):
        """Piu' scene di fila. Ogni scena finita resta salvata: dopo un'interruzione si riparte da li'."""
        scene = l["scene"]
        if not all("testi" in s for s in scene):
            if PROVA or impostazione("traduci") == "no":
                for s in scene:
                    s["testi"] = {"foto": s["idea"], "moto": s["idea"]}
            else:
                richieste = {}
                for i, s in enumerate(scene):
                    richieste[f"foto{i}"] = (frasi.SISTEMA_FOTO, s["idea"], preset.luce_en(l.get("luce")), 12, 120)
                    richieste[f"moto{i}"] = (frasi.SISTEMA_MOTO, s["idea"], None, 6, 75)
                if l.get("suono") == "auto":
                    richieste["suono"] = (frasi.SISTEMA_SUONO, l["idea"], None, 4, 40)
                with self.avanzamento.passo("testi", "Scrivo le scene", impara=False):
                    scritti = await self._scrivi(richieste, l["seme"])
                for i, s in enumerate(scene):
                    s["testi"] = {k: scritti[f"{k}{i}"] or s["idea"] for k in ("foto", "moto")}
                l["testi"] = {"suono": scritti.get("suono") or l["idea"]}
            self.salva()
        l.setdefault("clip", [])
        stesso = l.get("stesso") and (PROVA or catalogo.installato("ritocco"))
        for i, s in enumerate(scene):
            nome = f"{l['id']}-{i + 1}"
            if i < len(l["clip"]) and trova_file(l["clip"][i]).exists():
                continue
            del l["clip"][i:]
            if not (s.get("scena") and trova_file(s["scena"]).exists()):
                testo = frasi.per_foto(s["testi"]["foto"], l.get("stile"), l.get("luce"))
                primo = trova_file(l["foto"]) if l.get("foto") else trova_file(scene[0]["scena"]) if i else None
                s["scena"] = await self._scena(l, testo, nome, primo if stesso else None)
                if i == 0:
                    l["scena"] = s["scena"]
                self.salva()
            testo = frasi.per_video(s["testi"]["moto"], l.get("stile"), s.get("camera"), s.get("effetto"))
            l["clip"].append(archivia(await self._anima(l, testo, s["scena"]), ALTRO, nome + "-clip"))
            self.salva()
        pezzi = [trova_file(c) for c in l["clip"]]
        d = await asyncio.to_thread(montaggio.leggi, pezzi[0])
        intero = montaggio.cartella_lavoro() / "storia.mp4"
        with self.avanzamento.passo("unisci", "Monto la storia"):
            await montaggio.unisci(pezzi, intero, (d["w"], d["h"]), 24 if 23 < d["fps"] < 25 else 30, self._annullato,
                                   dissolvenza=0.4 if l.get("dissolvenza") else 0)
        await self._finisci_video(l, intero)
        for c in l.pop("clip"):
            trova_file(c).unlink(missing_ok=True)

    async def _fai_copione(self, l):
        """Divide un'idea in scene: le vede e le corregge chi usa l'app, prima di partire."""
        if PROVA:
            l["scene"] = [f"{l['idea']}, scena {i + 1}." for i in range(l["quante"])]
            return
        with self.avanzamento.passo("testi", "Divido l'idea in scene", impara=False):
            for giro in range(2):
                grafo = flussi.scrivi({"scene": (frasi.SISTEMA_STORIA % l["quante"], frasi.domanda(l["idea"]), 500)},
                                      l["seme"] + giro)
                trovate = frasi.scene(m.testo_prodotto(await self._motore(grafo, None), "scene"), l["quante"])
                if trovate:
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
        if l["suono"] == "auto":
            await self._testi(l, ["suono"])
        origine = trova_file(l["origine_file"])
        dest = montaggio.cartella_lavoro() / "audio.mp4"
        await self._aggiungi_suono(l, origine, dest)
        await self._registra_video(l, dest)

    async def _fai_unisci(self, l):
        pezzi = [trova_file(p) for p in l["pezzi"]]
        dati = [await asyncio.to_thread(montaggio.leggi, p) for p in pezzi]
        prima = dati[0]
        grande = max((d for d in dati if montaggio.formato_di(d["w"], d["h"]) == montaggio.formato_di(prima["w"], prima["h"])),
                     key=lambda d: d["w"])
        dest = montaggio.cartella_lavoro() / "unito.mp4"
        with self.avanzamento.passo("unisci", "Unisco i video", impara=False):
            await montaggio.unisci(pezzi, dest, (grande["w"], grande["h"]), 30, self._annullato,
                                   dissolvenza=0.4 if l.get("dissolvenza") else 0)
        await self._registra_video(l, dest)


# ---------------------------------------------------------------- file

def trova_file(nome):
    """I risultati stanno in «creazioni»; foto caricate, copertine e pezzi in «creazioni/altro»."""
    p = CREAZIONI / nome
    return p if p.exists() else ALTRO / nome


def nome_leggibile(l):
    parole = re.sub(r"[^\w]+", " ", l.get("idea", ""), flags=re.A).split()
    return "-".join([*(p.lower() for p in parole[:5]), *(["4k"] if l["tipo"] == "4k" or l.get("quattrok") else []),
                     l["id"][:5]])


def archivia(origine, cartella, nome):
    dest = cartella / (nome + origine.suffix)
    cartella.mkdir(parents=True, exist_ok=True)
    shutil.move(origine, dest)
    return dest.name


def prepara_foto(origine, misura, nome):
    """Copia una foto dove la legge il motore: riempie la misura, oppure circa 1 megapixel a multipli di 16."""
    INGRESSO.mkdir(parents=True, exist_ok=True)
    with Image.open(origine) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        if misura is None:
            k = min(1.4, (1024 * 1024 / (im.width * im.height)) ** 0.5)
            misura = tuple(max(256, round(x * k / 16) * 16) for x in im.size)
        ImageOps.fit(im, misura, Image.LANCZOS).save(INGRESSO / nome)
    return nome
