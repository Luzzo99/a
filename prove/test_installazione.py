"""Installazione, riparazione e avvio con pezzi finti: python prove/test_installazione.py"""
import asyncio
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

os.environ.pop("STUDIO_PROVA", None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import comune  # noqa: E402

CASA = Path(tempfile.mkdtemp(prefix="studio-installa-"))
for nome, dove in (("CREAZIONI", "creazioni"), ("ALTRO", "creazioni/altro"), ("MOTORE", "motore"), ("COMFY", "motore/ComfyUI"),
                   ("INGRESSO", "motore/ingresso"), ("USCITA", "motore/uscita"), ("MODELLI", "motore/modelli"),
                   ("LAVORO", "motore/lavoro"), ("REGISTRO", "motore/studio.log"), ("STRUMENTI", "strumenti"),
                   ("INGRANDITORE", "strumenti/esrgan"), ("ESRGAN", "strumenti/esrgan/x.exe"),
                   ("IMPOSTAZIONI", "motore/impostazioni.json")):
    setattr(comune, nome, CASA / dove)
    (CASA / dove).parent.mkdir(parents=True, exist_ok=True)

import catalogo  # noqa: E402
import installazione  # noqa: E402
import motore  # noqa: E402
import server  # noqa: E402
import sistema  # noqa: E402
from comune import Problema  # noqa: E402


class Prove(unittest.TestCase):
    def setUp(self):
        for c in (comune.MOTORE, comune.STRUMENTI):
            shutil.rmtree(c, ignore_errors=True)
            c.mkdir(parents=True)
        (comune.MOTORE / "temp").mkdir()
        self.i = installazione.Installazione()

    def finto(self, dove, nome, cosa):
        p = mock.patch.object(dove, nome, cosa)
        p.start()
        self.addCleanup(p.stop)

    def test_ripara_mentre_scarica(self):
        """Si aspetta che lo scaricamento in corso si fermi, poi si ricomincia da capo ricontrollando tutto."""
        giri = []

        def gira():
            giri.append(self.i.a_fondo)
            while len(giri) == 1 and not self.i.alt.is_set():
                time.sleep(0.01)
            time.sleep(0.3)
        self.finto(self.i, "_gira", gira)
        self.finto(installazione, "raggiungibile", lambda url: True)
        self.finto(sistema, "disco_libero_gb", lambda p: 100)
        self.i.avvia()
        installazione.SEGNO.write_text("{}")
        copia = installazione.COPIA / "archivio"
        copia.mkdir(parents=True)
        due = [threading.Thread(target=self.i.ripara) for _ in range(2)]  # chiesto insieme dal PC e dall'iPhone
        for t in due:
            t.start()
        for t in due:
            t.join(5)
        self.i.thread.join(5)
        self.assertEqual(giri, [False, True])
        self.assertFalse(installazione.SEGNO.exists() or copia.exists())

    def test_ripara_senza_internet_non_smonta_niente(self):
        self.finto(installazione, "raggiungibile", lambda url: False)
        installazione.SEGNO.write_text("{}")
        self.assertRaisesRegex(Problema, "serve internet", self.i.ripara)
        self.assertTrue(installazione.SEGNO.exists())

    def test_ripara_senza_spazio_non_smonta_niente(self):
        self.finto(installazione, "raggiungibile", lambda url: True)
        self.finto(sistema, "disco_libero_gb", lambda p: 6)
        installazione.SEGNO.write_text("{}")
        self.assertRaisesRegex(Problema, "servono circa 8 GB", self.i.ripara)
        self.assertTrue(installazione.SEGNO.exists())
        self.i.scelti = ["immagini", "video"]  # mentre i modelli arrivano: il motore nuovo prende il posto del vecchio
        with mock.patch.object(sistema, "disco_libero_gb", lambda p: 42):  # 26 di modelli e 15 di margine
            self.i._controlla_disco(installazione.motore_gb(da_capo=True))
        self.i.scelti = []
        presi = comune.MOTORE / "temp/torch.whl"  # i 2 GB gia' scaricati non si chiedono un'altra volta
        presi.parent.mkdir(exist_ok=True)
        with open(presi, "wb") as f:
            f.truncate(2_100_000_000)
        self.i._controlla_disco(installazione.motore_gb())

    def test_rinunciare_a_un_pacchetto_che_non_ci_sta(self):
        self.i.scelti = [p["id"] for p in catalogo.PACCHETTI]
        self.i.stato["errore"] = "Sul disco servono circa 90 GB"
        self.i.togli("massima")
        self.assertFalse({"massima", "effetti"} & set(comune.leggi_json(installazione.SCELTE, [])))
        self.assertEqual(self.i.pubblico()["errore"], "")
        base = {catalogo.FILE[n] for p in catalogo.PACCHETTI if p.get("serve") for n in p["file"]}
        with mock.patch.object(catalogo, "installato", lambda id_: False):  # quelli in comune con «Video» possono essere gia' arrivati
            self.assertFalse(base & set(catalogo.solo_suoi("massima")))

    def test_la_pagina_chiede_lo_spazio_del_programma(self):
        """Contando i pezzi gia' presi, e una volta sola il file che sta in due pacchetti."""
        scelti = ["immagini", "video", "massima", "effetti"]
        for n, quanto in (("umt5", 0), ("wan22h", 14e9), ("rife", 1)):
            f = catalogo.FILE[n]
            p = catalogo.percorso(f)
            p.parent.mkdir(parents=True, exist_ok=True)
            with open(p.with_name(f.nome + ".parziale"), "wb") as h:
                h.truncate(int(quanto))
            pagina = sum(p["manca"] for p in installazione.elenco_pacchetti({"ram": 32}) if p["id"] in scelti)
            programma = catalogo.da_scaricare(catalogo.mancanti(scelti)) / 1e9
            self.assertTrue(0 <= pagina - programma <= 0.4, (n, pagina, programma))

    def test_la_fila_aspetta_il_motore(self):
        """Aperta una versione nuova con dei lavori in fila, non devono finire tutti in errore mentre si installa."""
        for tipo, attese in (("video", 2), ("unisci", 0)):  # per unire i video il motore non serve
            coda = mock.Mock(ciclo=mock.AsyncMock(), elenco=[{"stato": "in coda", "tipo": tipo}, {"stato": "fatto", "tipo": "video"}])
            self.finto(server, "coda", coda)
            self.finto(installazione, "motore_pronto", mock.Mock(side_effect=[False, False, True]))
            with mock.patch.object(server.asyncio, "sleep", mock.AsyncMock()) as dorme:
                asyncio.run(server._ciclo())
            self.assertEqual((dorme.await_count, coda.ciclo.await_count), (attese, 1))

    def test_ripara_con_il_driver_vecchio_non_smonta_niente(self):
        for nome, valore in (("WINDOWS", True), ("CPU", False), ("raggiungibile", lambda url: True)):
            self.finto(installazione, nome, valore)
        self.finto(sistema, "cuda_del_driver", lambda: None)
        installazione.SEGNO.write_text("{}")
        for scheda, testo in ((None, "Non trovo la scheda"), ({"driver": "551.10"}, "è vecchio")):
            with mock.patch.object(sistema, "scheda", lambda s=scheda: s):
                self.assertRaisesRegex(Problema, testo, self.i.ripara)
        self.assertTrue(installazione.SEGNO.exists())

    def test_disco_pieno_durante_un_comando(self):
        for uscita, testo in (("Spazio su disco insufficiente. (os error 112)", "disco è pieno"),
                              ("Accesso negato. (os error 5)", "l'antivirus")):
            with self.assertRaisesRegex(Problema, testo):
                self.i._comando([sys.executable, "-c", f"print({uscita!r}); raise SystemExit(2)"], "Forse è l'antivirus.")

    def test_spazio_anche_solo_per_il_motore(self):
        self.finto(installazione, "python_pronto", lambda: False)
        for liberi, bene in ((5, False), (9, True)):
            with mock.patch.object(sistema, "disco_libero_gb", lambda p, g=liberi: g):
                if bene:
                    self.i._controlla_pc()
                else:
                    self.assertRaisesRegex(Problema, "servono circa 8 GB", self.i._controlla_pc)

    def test_scheda_che_non_risponde_butta_la_copia(self):
        """Se manca un pezzo tolto dall'antivirus, «Riprova» deve prenderlo di nuovo e non dalla copia di uv."""
        self.finto(catalogo, "RUOTE", [])
        self.finto(self.i, "_pip", lambda *a: (installazione.COPIA / "archivio").mkdir(parents=True))
        self.finto(self.i, "_copia_runtime", lambda: None)
        self.finto(self.i, "_comando", mock.Mock(side_effect=Problema("non riesce a usare la scheda")))
        self.assertRaises(Problema, self.i._installa_python)
        self.finto(installazione, "WINDOWS", True)
        self.assertFalse(installazione.COPIA.exists() or installazione.python_pronto())
        self.assertEqual(installazione.motore_gb(), 0)  # e' gia' al suo posto: «Riprova» non chiede altri 8 GB
        self.assertEqual(installazione.motore_gb(da_capo=True), 8)

    def test_il_motore_non_si_accende_a_meta_installazione(self):
        m = motore.Motore()
        self.finto(installazione, "motore_pronto", lambda: False)
        self.finto(m, "avvia", mock.Mock())
        self.assertRaisesRegex(Problema, "ancora installando", asyncio.run, m.pronto())
        m.avvia.assert_not_called()

    def test_porte_messe_da_parte_da_windows(self):
        """Hyper-V e simili si prendono blocchi di porte: si passa subito alla prossima, e se sono tutte prese a una qualunque."""
        libera = None

        class Presa:
            def __init__(self):
                self.porta = None

            def setsockopt(self, *a):
                pass

            def bind(self, dove):
                self.porta = dove[1] or 51234
                if self.porta < libera:
                    e = OSError("riservata")
                    e.winerror = 10013
                    raise e

            def getsockname(self):
                return "0.0.0.0", self.porta

            def close(self):
                pass
        attese = []
        self.finto(server.socket, "socket", Presa)
        self.finto(server, "_risponde", lambda porta: False)
        self.finto(server.time, "sleep", attese.append)
        for libera in (server.PORTE[2], server.RISERVA[0], 51234):
            self.assertEqual(server.apri_porta()[1], libera)
        self.assertEqual(attese, [])
        permesso = (comune.APP / "permetti_rete.ps1").read_text()
        for fascia in (server.PORTE, server.RISERVA):  # l'iPhone deve poter entrare da tutte e due
            self.assertIn(f"'{fascia[0]}-{fascia[-1]}'", permesso)

    def test_il_motore_di_prima_sparisce_con_calma(self):
        """Dopo un guasto di memoria si riaccende subito, ma Windows tiene occupato il registro ancora per un attimo."""
        registro, vero, giri = comune.MOTORE / "motore.log", Path.replace, []
        registro.write_text("prima")

        def occupato(da, a):
            giri.append(da)
            if len(giri) < 4:
                raise PermissionError(13, "in uso")
            return vero(da, a)
        self.finto(Path, "replace", occupato)
        self.finto(motore.subprocess, "Popen", mock.Mock())
        self.finto(motore.time, "sleep", lambda s: None)
        self.finto(sistema, "lega_al_programma", lambda p: None)
        m = motore.Motore()
        m.avvia()
        m.log.close()
        self.assertEqual((comune.MOTORE / "motore-precedente.log").read_text(), "prima")
        motore.subprocess.Popen.assert_called_once()

    def test_il_registro_non_racconta_l_archivio(self):
        p = comune.MOTORE / "archivio.json"
        p.write_bytes(b'[{"idea": "la mia idea segreta \xff\xfe"}]')
        self.assertEqual(comune.leggi_json(p, []), [])
        testo = comune.REGISTRO.read_text(encoding="utf8")
        self.assertIn("rovinato", testo)
        self.assertNotIn("segreta", testo)

    def test_mezza_faccina(self):
        self.assertEqual(server.idea_di({"idea": "un gatto \ud83d"}), "un gatto")
        self.assertEqual(server.idea_di({"idea": "un gatto 🐱"}), "un gatto 🐱")


if __name__ == "__main__":
    threading.excepthook = lambda a: None
    try:
        unittest.main()
    finally:
        shutil.rmtree(CASA, ignore_errors=True)
