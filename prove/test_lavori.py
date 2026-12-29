"""La coda dei lavori con un motore finto che sa anche guastarsi: python prove/test_lavori.py"""
import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

os.environ["STUDIO_PROVA"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import comune  # noqa: E402

CASA = Path(tempfile.mkdtemp(prefix="studio-lavori-"))
for nome, dove in (("CREAZIONI", "creazioni"), ("ALTRO", "creazioni/altro"), ("MOTORE", "motore"),
                   ("INGRESSO", "motore/ingresso"), ("USCITA", "motore/uscita"), ("MODELLI", "motore/modelli"),
                   ("LAVORO", "motore/lavoro"), ("REGISTRO", "motore/studio.log"), ("IMPOSTAZIONI", "motore/impostazioni.json")):
    setattr(comune, nome, CASA / dove)
    (CASA / dove).parent.mkdir(parents=True, exist_ok=True)

import catalogo  # noqa: E402
import flussi  # noqa: E402
import lavori  # noqa: E402
import montaggio  # noqa: E402
import motore  # noqa: E402
from comune import ALTRO, CREAZIONI, INGRESSO, USCITA, Annullato, Problema  # noqa: E402
from PIL import Image  # noqa: E402


def ffmpeg(*args):
    subprocess.run([montaggio.FFMPEG, "-y", "-v", "error", *map(str, args)], check=True)


class MotoreFinto:
    """Legge le ricette finte e crea davvero i file con ffmpeg. guasti = che cosa deve succedere a ogni giro."""

    def __init__(self, *guasti):
        self.opzioni, self.guasti = [], list(guasti)
        self.giri, self.fatti, self.tenuto, self.partenze = 0, [], [], []

    async def esegui(self, grafo, avanza, anteprima, annullato, tieni):
        self.giri += 1
        self.tenuto.append(tieni)
        self.partenze += [f.stat().st_mtime_ns for f in INGRESSO.glob("inizio.*")]
        if self.guasti and (g := self.guasti.pop(0)):
            raise g
        if annullato():
            raise Annullato
        i = grafo["img"]["inputs"] if "img" in grafo else None
        nome = f"g{self.giri}"
        if i and "crea" in grafo:
            dest, fps = USCITA / (nome + ".mp4"), grafo["crea"]["inputs"]["fps"]
            ffmpeg("-f", "lavfi", "-i", f"testsrc2=s={i['width']}x{i['height']}:r={fps}", "-frames:v", i["batch_size"],
                   "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", dest)
        elif i:
            dest = USCITA / (nome + ".png")
            Image.new("RGB", (i["width"], i["height"]), (80, 120, 160)).save(dest)
        else:
            dest = USCITA / (nome + ".flac")
            ffmpeg("-f", "lavfi", "-i", "sine=r=44100", "-t", grafo["dec"]["inputs"]["duration"], dest)
        self.fatti.append((i or {}).get("width"))
        return {"salva": {"files": [{"filename": dest.name, "subfolder": ""}]}}

    async def libera(self):
        pass

    def chiudi(self):
        self.fatti.append("chiuso")


class Coda(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        for c in (CREAZIONI, INGRESSO, USCITA):
            shutil.rmtree(c, ignore_errors=True)
        for c in (CREAZIONI, ALTRO, INGRESSO, USCITA):
            c.mkdir(parents=True, exist_ok=True)
        for f in (lavori.TEMPI, comune.IMPOSTAZIONI):
            f.unlink(missing_ok=True)

    async def svolgi(self, coda, *elenco):
        """Fa lavorare la coda finche' tutti questi lavori non hanno finito."""
        giro = asyncio.create_task(coda.ciclo())
        try:
            for _ in range(8000):  # con il computer occupato il 4K puo' volerci minuti
                if all(l["stato"] in lavori.FINITI for l in elenco) and coda.attivo is None:
                    return
                await asyncio.sleep(0.05)
            self.fail(f"mai finiti: {elenco}")
        finally:
            giro.cancel()
            await asyncio.gather(giro, return_exceptions=True)

    def video(self, coda, **x):
        return coda.aggiungi(coda.nuovo("video", **{"idea": "una barca", "motore": "veloce", "secondi": "3",
                                                    "formato": "orizzontale", **x}))

    def storia(self, coda, n=3, **x):
        return coda.aggiungi(coda.nuovo("storia", idea="tre barche", scene=[{"idea": f"barca {i}"} for i in range(n)],
                                        motore="veloce", secondi="3", formato="orizzontale", **x))

    async def test_video(self):
        coda = lavori.Lavori(MotoreFinto())
        l = self.video(coda)
        self.assertIsNone(coda.stima(l), "la prima volta non si promette nessun tempo")
        await self.svolgi(coda, l)
        self.assertEqual((l["stato"], l.get("nota"), l.get("clip")), ("fatto", None, None), l)
        n, fps = flussi.risultato("veloce", "3")
        self.assertEqual(l["misura"], list(flussi.MISURE_VIDEO["veloce"]["orizzontale"][0]))
        self.assertAlmostEqual(l["durata_video"], n / fps, 1)
        self.assertFalse(list(ALTRO.glob("*-clip*")), "i pezzi intermedi vanno via")
        self.assertIsInstance(coda.stima(coda.nuovo("video", idea="un faro", motore="veloce", secondi="5",
                                                    formato="orizzontale")), int, "dopo la prima volta si sa")

    async def test_riprova_tiene_le_scene_fatte(self):
        m = MotoreFinto(None, None, None, Problema("guasto"))  # immagine e video della prima, immagine della seconda, poi si rompe
        coda = lavori.Lavori(m)
        l = self.storia(coda)
        await self.svolgi(coda, l)
        self.assertEqual((l["stato"], l["errore"], len(l["clip"])), ("errore", "guasto", 1), l)
        prima = m.giri
        coda.riprova(l)
        self.assertEqual((l["stato"], "errore" in l), ("in coda", False))
        await self.svolgi(coda, l)
        self.assertEqual(l["stato"], "fatto", l)
        self.assertEqual(m.giri - prima, 3, "mancavano solo un video, un'immagine e un video")

    async def test_poca_memoria_scende_di_misura(self):
        m = MotoreFinto(None, motore.PocaMemoria("poca"))
        coda = lavori.Lavori(m)
        l = self.video(coda)
        await self.svolgi(coda, l)
        self.assertEqual((l["stato"], l["misura"]), ("fatto", list(flussi.MISURE_VIDEO["veloce"]["orizzontale"][1])), l)
        self.assertIn("più piccolo", l["nota"])

    async def rifai(self, coda, l):
        """Il tasto «Rifai diverso», passando dal codice vero del server."""
        import server
        server.coda = coda
        await server.azione(SimpleNamespace(match_info={"id": l["id"], "azione": "rifai"}, can_read_body=False))
        await self.svolgi(coda, coda.elenco[-1])
        return coda.elenco[-1]

    async def test_rifai_dopo_la_nota_torna_al_massimo(self):
        """La nota dice di chiudere i giochi e rifarlo: chi lo fa deve avere davvero il video migliore."""
        coda = lavori.Lavori(MotoreFinto(None, motore.PocaMemoria("poca")))
        l = self.video(coda)
        await self.svolgi(coda, l)
        self.assertIn("«Rifai diverso»", l["nota"])
        nuovo = await self.rifai(coda, l)
        self.assertEqual((nuovo["misura"], nuovo.get("nota")),
                         (list(flussi.MISURE_VIDEO["veloce"]["orizzontale"][0]), None), nuovo)

        fatti, guasto = [], motore.PocaMemoria("poca")

        async def nuovo_4k(l, origine, dest, fps):
            fatti.append("nuovo")
            if len(fatti) < 4:
                raise guasto
            shutil.copy(origine, dest)

        async def classico(origine, dest, *_):
            fatti.append("classico")
            shutil.copy(origine, dest)
        vero, montaggio.ingrandisci_classico, coda._4k_nuovo = montaggio.ingrandisci_classico, classico, nuovo_4k
        try:
            for giro in range(3):  # due volte non riesce, la terza non ci prova nemmeno e lo dice
                x = coda.aggiungi(coda.nuovo("4k", idea="una barca", origine_file=nuovo["file"], origine=nuovo["id"]))
                await self.svolgi(coda, x)
                self.assertIn("«Rifai diverso»", x["nota"])
            self.assertEqual(fatti, ["nuovo", "classico", "nuovo", "classico", "classico"])
            x = await self.rifai(coda, x)
            self.assertEqual((fatti[5:], x.get("nota")), (["nuovo"], None))
        finally:
            montaggio.ingrandisci_classico = vero

    async def test_memoria_finita_all_ultimo_passaggio(self):
        """Finisce mentre si decodifica: si rifa' a riquadri piccoli, senza rimpicciolire il video."""
        poca = motore.PocaMemoria("poca", "dec")
        for guasti, gradino, tenuto in (((None, poca), 0, [False, True, False]),
                                        ((None, poca, poca), 1, [False, True, False, False])):
            coda = lavori.Lavori(m := MotoreFinto(*guasti))
            l = self.video(coda)
            await self.svolgi(coda, l)
            self.assertEqual((l["stato"], l["misura"]), ("fatto", list(flussi.MISURE_VIDEO["veloce"]["orizzontale"][gradino])))
            self.assertEqual("nota" in l, bool(gradino), l)
            self.assertEqual(m.tenuto, tenuto, "il motore resta acceso solo la prima volta")
            self.assertEqual(m.partenze[0], m.partenze[1], "un file nuovo farebbe rifare tutto")
            self.assertEqual((comune.ricordo("riquadri_veloce", 0), comune.ricordo("misura_veloce", 0)), (1, gradino))
            scade = comune.impostazione("imparato_riquadri_veloce")
            await self.svolgi(coda, self.video(coda))
            self.assertEqual(comune.impostazione("imparato_riquadri_veloce"), scade, "un video riuscito non lo rinnova")
            comune.IMPOSTAZIONI.unlink()
        for nome in flussi.MOTORI:  # le ricette vere accettano tutti e due i riquadri
            lati = [flussi.video(nome, "x", (832, 480), 49, 1, "a.png", piccoli=p)["dec"]["inputs"]["tile_size"]
                    for p in (False, True)]
            self.assertGreater(*lati)

    async def test_motore_caduto_riparte_prudente(self):
        m = MotoreFinto(None, motore.Caduto("caduto"))
        coda = lavori.Lavori(m)
        l = self.video(coda)
        await self.svolgi(coda, l)
        self.assertEqual((l["stato"], coda.livello), ("fatto", 1), l)
        self.assertEqual(m.opzioni, lavori.PRUDENZA[1])
        self.assertEqual(lavori.ricordo("prudenza", 0), 1)

    async def test_4k_non_riuscito_tiene_il_video(self):
        async def classico(origine, dest, fps, disegno, avanza, annullato):
            raise Problema("disco lento.")
        vero, montaggio.ingrandisci_classico = montaggio.ingrandisci_classico, classico
        try:
            poca = motore.PocaMemoria("poca")
            coda = lavori.Lavori(MotoreFinto(None, None, poca, poca))
            l = self.video(coda, quattrok=True)
            await self.svolgi(coda, l)
        finally:
            montaggio.ingrandisci_classico = vero
        self.assertEqual(l["stato"], "fatto", l)
        self.assertTrue((CREAZIONI / l["file"]).exists())
        self.assertIn("il 4K non è riuscito: disco lento.", l["nota"])
        self.assertFalse(coda.pubblico(l)["in4k"])
        self.assertNotIn("quattrok", l)

    async def test_fermato_o_guasto_dopo_il_video(self):
        """Il video c'e' gia': qualunque cosa succeda all'audio o al 4K non si perde."""
        for passo, errore in (("_porta_in_4k", Annullato()), ("_porta_in_4k", OSError(28, "disco pieno")),
                              ("_aggiungi_suono", Annullato())):
            coda, salvi = lavori.Lavori(MotoreFinto()), []

            async def rotto(l, video, dest, errore=errore, coda=coda, salvi=salvi):
                salvi.append(coda.pubblico(l)["salvo"])
                raise errore
            setattr(coda, passo, rotto)
            l = self.video(coda, quattrok=True, suono="mare")
            await self.svolgi(coda, l)
            self.assertEqual((l["stato"], salvi), ("fatto", [True]), l)
            self.assertTrue((CREAZIONI / l["file"]).exists())
            self.assertNotIn("quattrok", l)
            self.assertEqual("suono" in l, passo == "_porta_in_4k")
            self.assertIn("Hai fermato" if isinstance(errore, Annullato) else "non è riuscito", l["nota"])

    async def test_video_con_la_forma_della_foto(self):
        """Una foto dell'iPhone (3:4) non si taglia; una striscia lunghissima si', perche' il motore non ci arriva."""
        for misura, intera, attesa in (((1200, 1600), True, 0.75), ((1200, 1600), False, 704 / 1280), ((400, 1600), True, 0.5)):
            Image.new("RGB", misura, (90, 140, 200)).save(ALTRO / "foto-prova.png")
            coda = lavori.Lavori(MotoreFinto())
            l = self.video(coda, foto="foto-prova.png", formato="verticale", intera=intera)
            await self.svolgi(coda, l)
            self.assertEqual(l["stato"], "fatto", l)
            self.assertAlmostEqual(l["misura"][0] / l["misura"][1], attesa, delta=0.03)

    async def test_4k_riprende_dai_pezzi_fatti(self):
        m = MotoreFinto(None, None, None, None, Problema("guasto"))
        coda = lavori.Lavori(m)
        l = self.video(coda)
        await self.svolgi(coda, l)
        k = coda.aggiungi(coda.nuovo("4k", idea="x", origine=l["id"], origine_file=l["file"], formato="orizzontale"))
        await self.svolgi(coda, k)
        self.assertEqual(k["stato"], "errore", k)
        fatti = list(ALTRO.glob(f"{k['id']}-4k*.mp4"))
        self.assertEqual(len(fatti), 2)
        prima = m.giri
        coda.riprova(k)
        await self.svolgi(coda, k)
        self.assertEqual((k["stato"], coda.pubblico(k)["in4k"]), ("fatto", True), k)
        pezzi = len(await self.pezzi(l))
        self.assertEqual(m.giri - prima, pezzi - 2)
        self.assertFalse(list(ALTRO.glob(f"{k['id']}-4k*.mp4")))
        self.assertAlmostEqual(k["durata_video"], l["durata_video"], 1)

    async def pezzi(self, l):
        c = CASA / "taglio"
        c.mkdir(exist_ok=True)
        return (await montaggio.taglia_per_4k(CREAZIONI / l["file"], l["fps"], c, lambda: False))[0]

    async def test_allunga_un_4k_rifinisce_la_parte_nuova(self):
        coda = lavori.Lavori(MotoreFinto())
        l = self.video(coda, quattrok=True)
        await self.svolgi(coda, l)
        self.assertTrue(coda.pubblico(l)["in4k"], l)
        a = coda.aggiungi(coda.nuovo("allunga", idea="vira a destra", origine=l["id"], origine_file=l["file"],
                                     motore="veloce", secondi="3", formato="orizzontale"))
        self.assertIn("4k:nuovo", [c for c, _ in coda._previsti(a)])
        await self.svolgi(coda, a)
        self.assertEqual((a["stato"], a["misura"]), ("fatto", l["misura"]), a)
        n, fps = flussi.risultato("veloce", "3")
        self.assertAlmostEqual(a["durata_video"], (2 * n - flussi.MOTORI["veloce"].coda) / fps, 1)

    async def test_allunga_rispetta_forma_e_velocita(self):
        """Il motore lavora a multipli di 32 e a 24 al secondo: la parte nuova deve tornare come il video di partenza."""
        for (w, h), fps in (((960, 540), 25), ((960, 600), 50), ((540, 960), 24)):
            ffmpeg("-f", "lavfi", "-i", f"testsrc2=s={w}x{h}:r={fps}", "-frames:v", fps, "-c:v", "libx264", "-preset",
                   "ultrafast", "-pix_fmt", "yuv420p", CREAZIONI / "mio.mp4")
            coda, nuovi = lavori.Lavori(MotoreFinto()), []
            vero = montaggio.unisci

            async def unisci(pezzi, *args, vero=vero, nuovi=nuovi, **altro):
                nuovi.append(montaggio.leggi(pezzi[1]))
                await vero(pezzi, *args, **altro)
            montaggio.unisci = unisci
            try:
                a = coda.aggiungi(coda.nuovo("allunga", idea="avanti", origine_file="mio.mp4", motore="veloce", secondi="3",
                                             formato=montaggio.formato_di(w, h)))
                await self.svolgi(coda, a)
            finally:
                montaggio.unisci = vero
            self.assertEqual((a["stato"], a["misura"], a["fps"]), ("fatto", [w, h], min(fps, 25)), a)
            self.assertAlmostEqual(nuovi[0]["w"] / nuovi[0]["h"], w / h, delta=0.003)
            self.assertAlmostEqual(a["durata_video"], 1 + (73 - 9) / 24, delta=0.06)

    async def test_il_copione_passa_davanti(self):
        coda = lavori.Lavori(MotoreFinto())
        v = self.video(coda)
        c = coda.aggiungi(coda.nuovo("copione", idea="una storia", quante=3))
        v["creato"] -= 5
        await self.svolgi(coda, c)
        self.assertEqual(len(c["scene"]), 3)
        await self.svolgi(coda, v)

    async def test_annulla(self):
        coda = lavori.Lavori(MotoreFinto())
        a, b = self.video(coda), self.video(coda)
        coda.annulla(b)
        await self.svolgi(coda, a)
        self.assertEqual((a["stato"], b["stato"]), ("fatto", "annullato"))

    async def test_dopo_uno_spegnimento(self):
        coda = lavori.Lavori(MotoreFinto())
        l = self.video(coda)
        l["stato"] = "in corso"
        coda.salva()
        for atteso in ("in coda", "errore"):
            coda = lavori.Lavori(MotoreFinto())
            l = coda.elenco[0]
            self.assertEqual(l["stato"], atteso)
            if atteso == "in coda":
                l["stato"] = "in corso"
                coda.salva()

    async def test_chiuso_bene_non_conta_come_guasto(self):
        coda = lavori.Lavori(MotoreFinto())
        l = self.video(coda)
        l["stato"], coda.attivo = "in corso", l
        coda.metti_da_parte()
        l = lavori.Lavori(MotoreFinto()).elenco[0]
        self.assertEqual((l["stato"], l.get("tentativi")), ("in coda", None))

    async def test_il_motore_che_non_parte_non_salva_l_idea_al_posto_dei_testi(self):
        """Altrimenti dopo la riparazione «Riprova» userebbe per sempre l'idea in italiano, senza dirlo."""
        m = MotoreFinto()

        async def pronto(annullato=None):
            raise Problema("Il motore non parte.")
        m.pronto = pronto
        coda = lavori.Lavori(m)
        coda.avanzamento = mock.MagicMock()
        l = coda.nuovo("foto", idea="una barca a vela", formato="orizzontale")
        with mock.patch.object(lavori, "PROVA", False):
            with self.assertRaisesRegex(Problema, "non parte"):
                await coda._testi(l)
        self.assertNotIn("testi", l)

    async def test_memoria_finita_mentre_scrive_i_testi(self):
        """«Riprova» deve poterli scrivere; ma un PC che non ce la fa mai va avanti con le parole di chi ha scritto l'idea."""
        inglese = "Wide shot. A small white sailboat crosses a calm sea at sunset, and the warm light shines on the water."
        for quanti, esiti in ((1, [inglese]), (2, [None, inglese]), (4, [None, "una barca a vela", inglese])):
            comune.ricorda("senza_testi", 0, 0)
            m = MotoreFinto(*[motore.PocaMemoria("poca") for _ in range(quanti)])

            async def esegui(grafo, *resto, m=m):
                if m.guasti:
                    raise m.guasti.pop(0)
                return {n: {"text": [inglese]} for n, x in grafo.items() if x["class_type"] == "PreviewAny"}
            m.esegui, m.pronto = esegui, mock.AsyncMock()
            coda = lavori.Lavori(m)
            coda.avanzamento = mock.MagicMock()
            l = coda.nuovo("foto", idea="una barca a vela", formato="orizzontale")
            coda.attivo = l
            with mock.patch.object(lavori, "PROVA", False):
                for atteso in esiti:
                    if atteso is None:
                        with self.assertRaises(motore.PocaMemoria):
                            await coda._testi(l)
                        self.assertNotIn("testi", l)
                    else:  # dopo un'altra «Riprova» si chiedono di nuovo solo i testi che mancano davvero
                        await coda._testi(l)
                        self.assertEqual(l["testi"], {"foto": atteso})
            self.assertEqual("nota" in l, quanti == 4, "si dice solo se e' successo")
            self.assertEqual(coda._testi_mancanti(l), [])

    async def test_di_una_storia_si_riscrivono_solo_i_testi_mancanti(self):
        coda = lavori.Lavori(MotoreFinto())
        l = coda.nuovo("storia", idea="un viaggio", formato="orizzontale", suono="auto", testi={"suono": "un viaggio"}, scene=[
            {"idea": "un treno", "testi": {"foto": "A red train.", "moto": "un treno"}}, {"idea": "il mare"}])
        self.assertEqual(coda._testi_mancanti(l), ["moto0", "foto1", "moto1", "suono"])

    async def test_il_tempo_conta_anche_il_tentativo_non_riuscito(self):
        """Se si rifa' solo l'ultimo passaggio, il video non deve sembrare veloce come quello."""
        m, ora = MotoreFinto(None, motore.PocaMemoria("poca", "dec")), [0]
        vero = m.esegui

        async def esegui(*args):
            ora[0] += 100
            return await vero(*args)
        m.esegui = esegui
        coda = lavori.Lavori(m)
        with mock.patch.object(lavori, "orologio", lambda: ora[0]):
            await self.svolgi(coda, self.video(coda))
        self.assertEqual([v for k, v in json.loads(lavori.TEMPI.read_text()).items() if k.startswith("video:")], [200])

    async def test_chiuso_mentre_si_annulla(self):
        """Chi ha annullato e poi chiude il programma non deve ritrovarsi il lavoro che riparte da solo."""
        for salvo, resta in ((False, None), ("suono", ("in coda", "", False)), ("quattrok", ("in coda", "auto", False))):
            coda = lavori.Lavori(MotoreFinto())
            l = self.video(coda, suono="auto", quattrok=True)
            l["stato"], coda.attivo, coda.salvo = "in corso", l, salvo
            coda.annulla(l)
            coda.metti_da_parte()
            dopo = lavori.Lavori(MotoreFinto()).trova(l["id"])
            self.assertEqual(dopo and (dopo["stato"], dopo["suono"], dopo["quattrok"]), resta)

    async def test_elimina_solo_quello_che_non_serve_ad_altri(self):
        coda = lavori.Lavori(MotoreFinto())
        f = coda.aggiungi(coda.nuovo("foto", idea="un faro", formato="orizzontale"))
        await self.svolgi(coda, f)
        v = self.video(coda, foto=f["file"])
        self.assertTrue(coda.in_uso(f))
        await self.svolgi(coda, v)
        self.assertFalse(coda.in_uso(f))
        await coda.elimina(f)
        self.assertNotIn(f, coda.elenco)
        self.assertTrue((CREAZIONI / f["file"]).exists(), "serve ancora per rifare il video")
        await coda.elimina(v)
        self.assertFalse((CREAZIONI / v["file"]).exists())

    async def test_video_caricato(self):
        coda = lavori.Lavori(MotoreFinto())
        grezzo = ALTRO / "caricato-abc.video"
        ffmpeg("-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=2", "-pix_fmt", "yuv420p", "-f", "mp4", grezzo)
        l = coda.ricevi(grezzo)
        self.assertEqual(l["stato"], "arrivo")
        await asyncio.wait_for(asyncio.gather(*coda.in_arrivo.values()), 60)
        self.assertEqual((l["stato"], l["misura"], l["formato"]), ("fatto", [720, 1280], "verticale"), l)
        self.assertFalse(grezzo.exists())
        rotto = ALTRO / "caricato-def.video"
        rotto.write_bytes(b"non sono un video")
        l = coda.ricevi(rotto)
        await asyncio.wait_for(asyncio.gather(*coda.in_arrivo.values()), 60)
        self.assertEqual(l["stato"], "errore", l)
        self.assertFalse(rotto.exists())

    async def test_archivio_rovinato(self):
        coda = lavori.Lavori(MotoreFinto())
        self.video(coda)
        coda.salva()
        lavori.ARCHIVIO.write_text("{rotto", encoding="utf8")
        self.assertEqual(len(lavori.Lavori(MotoreFinto()).elenco), 1, "si riparte dalla copia")

    def test_barra(self):
        json.dump({"foto": 10}, open(lavori.TEMPI, "w"))
        a = lavori.Avanzamento([("foto", 2)])
        self.assertEqual(a.misura()[1], 20)
        with a.passo("foto", "Creo", 2):
            time.sleep(0.05)
            a.pezzo(1, 2)
            quota, _ = a.misura()
            self.assertGreaterEqual(quota, 0.5)
        self.assertEqual(a.misura()[0], 0.99)

    def test_barra_la_prima_volta(self):
        """Senza tempi imparati, e su un PC molto lento, la barra sale piano e non salta avanti."""
        lavori.TEMPI.unlink(missing_ok=True)
        ora, viste = [0], []
        with mock.patch.object(lavori, "orologio", lambda: ora[0]):
            a = lavori.Avanzamento([("testi", 3), ("scena", 1), ("video:veloce:1280x704:73", 1), ("suono", 1)])
            with a.passo("testi", "Scrivo", 3):
                for nome in ("testo_moto", "testo_suono", "testo_foto"):
                    for q in (0, 0.2, 0.4):
                        a.dal_motore(nome, q)
                        ora[0] += 170
                        viste.append(a.misura()[0])
            for chiave, dura in (("scena", 500), ("video:veloce:1280x704:73", 3000), ("suono", 400)):
                viste.append(a.misura()[0])
                with a.passo(chiave, "Creo"):
                    for q in (0, 0.5, 1):
                        a.dal_motore("ks", q)
                        ora[0] += dura / 3
                        viste.append(a.misura()[0])
        self.assertTrue(all(b >= a - 0.03 for a, b in zip(viste, viste[1:])), viste)
        self.assertGreater(viste[5], 0.05)   # si muove gia' mentre scrive
        self.assertLess(viste[8], 0.25)      # finiti i testi
        self.assertLess(viste[13], 0.45)     # appena cominciato il video
        self.assertGreater(viste[-1], 0.9)

    def test_ogni_effetto_extra_ha_i_suoi_file(self):
        for e in catalogo.EFFETTI_EXTRA:
            self.assertTrue(flussi.parola_speciale(e))
            for meta in ("high", "low"):
                self.assertIn(f"fx_{e}_{meta}", catalogo.FILE)


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(CASA, ignore_errors=True)
