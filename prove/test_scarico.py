"""Prova lo scaricatore contro un sito capriccioso: taglia, rallenta, risponde 429, corrompe."""
import hashlib
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import scarico  # noqa: E402

PAUSA_VERA = scarico._pausa
DATI = os.urandom(5 * 1024 * 1024 + 123)
IMPRONTA = hashlib.sha256(DATI).hexdigest()
stato = {}


class Sito(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        n = stato["richieste"] = stato.get("richieste", 0) + 1
        modo = self.path.strip("/")
        if modo == "429" and n <= 2:
            self.send_response(429)
            self.send_header("Retry-After", "0")
            self.end_headers()
            return
        if modo == "404":
            self.send_error(404)
            return
        if modo == "spostato":  # indirizzo relativo, come fa Hugging Face quando un archivio cambia nome
            self.send_response(307)
            self.send_header("Location", "/ok")
            self.end_headers()
            return
        if modo == "pagina" and n <= 2:  # Wi-Fi che chiede di accedere: arriva una pagina al posto del file
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"<html>entra</html>")
            return
        inizio = int(self.headers.get("Range", "bytes=0-").split("=")[1].rstrip("-"))
        stato.setdefault("inizi", []).append(inizio)
        if modo == "senza-ripresa":
            inizio = 0
        if inizio >= len(DATI):
            self.send_error(416)
            return
        corpo = DATI[inizio:]
        if modo == "guasto-una-volta" and n == 1:
            corpo = b"x" * len(corpo)
        if modo == "sempre-guasto":
            corpo = b"x" * len(corpo)
        self.send_response(206 if inizio else 200)
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        if modo in ("taglia", "senza-ripresa") and n <= 3:
            corpo = corpo[:1_500_000]
        self.wfile.write(corpo)


class Prove(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sito = ThreadingHTTPServer(("127.0.0.1", 0), Sito)
        threading.Thread(target=cls.sito.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.sito.server_port}/"
        scarico._pausa = lambda e, t: 0
        scarico.MARGINE_DISCO = 0

    @classmethod
    def tearDownClass(cls):
        cls.sito.shutdown()

    def setUp(self):
        stato.clear()
        self.dir = tempfile.TemporaryDirectory()
        self.dest = Path(self.dir.name) / "sotto" / "modello.bin"

    def tearDown(self):
        self.dir.cleanup()

    def prendi(self, modo, **k):
        return scarico.scarica(self.base + modo, self.dest, len(DATI), IMPRONTA, **k)

    def controlla(self):
        self.assertEqual(self.dest.read_bytes(), DATI)
        self.assertEqual([p.name for p in self.dest.parent.iterdir()], ["modello.bin"])

    def test_normale(self):
        visti = []
        self.prendi("ok", progresso=lambda f, t: visti.append((f, t)))
        self.controlla()
        self.assertEqual(visti[-1], (len(DATI), len(DATI)))

    def test_riprende_dopo_i_tagli(self):
        self.prendi("taglia")
        self.controlla()
        self.assertEqual(stato["inizi"], [0, 1_500_000, 3_000_000, 4_500_000])

    def test_sito_che_non_riprende(self):
        self.prendi("senza-ripresa")
        self.controlla()

    def test_429(self):
        self.prendi("429")
        self.controlla()

    def test_attesa_chiesta_dal_sito(self):
        for codice, testate, atteso in ((429, {"Retry-After": "7"}, 8), (429, {"RateLimit": '"resolvers";r=0;t=199'}, 200),
                                        (503, {}, 8), (429, {"Retry-After": "99999"}, 3600)):
            e = urllib.error.HTTPError("u", codice, "m", Message(), None)
            for k, v in testate.items():
                e.headers[k] = v
            self.assertEqual(PAUSA_VERA(e, 3), atteso)

    def test_archivio_spostato(self):
        self.prendi("spostato")
        self.controlla()

    def test_pagina_al_posto_del_file(self):
        self.prendi("pagina")
        self.controlla()

    def test_si_arrende_dopo_la_pazienza(self):
        vecchia, scarico.PAZIENZA = scarico.PAZIENZA, -1
        try:
            with self.assertRaisesRegex(scarico.ErroreScarico, "troppo tempo"):
                self.prendi("429")
        finally:
            scarico.PAZIENZA = vecchia

    def test_corrotto_una_volta(self):
        self.prendi("guasto-una-volta")
        self.controlla()

    def test_sempre_corrotto(self):
        with self.assertRaises(scarico.ErroreScarico):
            self.prendi("sempre-guasto")
        self.assertFalse(self.dest.exists())

    def test_404(self):
        with self.assertRaises(scarico.ErroreScarico):
            self.prendi("404")

    def test_pausa_e_ripresa(self):
        volte = []
        with self.assertRaises(scarico.Fermato):
            self.prendi("ok", ferma=lambda: len(volte) >= 2, progresso=lambda f, t: volte.append(f))
        self.assertFalse(self.dest.exists())
        self.prendi("ok")
        self.controlla()
        self.assertGreater(stato["inizi"][-1], 0)

    def test_pezzo_gia_completo(self):
        self.dest.parent.mkdir()
        self.dest.with_name("modello.bin.parziale").write_bytes(DATI)
        self.prendi("ok")
        self.controlla()
        self.assertNotIn("richieste", stato)

    def test_pezzo_troppo_lungo(self):
        self.dest.parent.mkdir()
        self.dest.with_name("modello.bin.parziale").write_bytes(DATI + b"zzz")
        self.prendi("ok")
        self.controlla()

    def test_senza_dimensione_ne_impronta(self):
        scarico.scarica(self.base + "ok", self.dest)
        self.controlla()

    def test_disco_pieno(self):
        with self.assertRaisesRegex(scarico.ErroreScarico, "Spazio"):
            scarico.scarica(self.base + "ok", self.dest, 10**15, IMPRONTA)


if __name__ == "__main__":
    unittest.main()
