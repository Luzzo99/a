"""Controlla il montaggio con video finti: numero esatto di fotogrammi, giunte, audio, misure, rotazione."""
import asyncio
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import comune  # noqa: E402

TEMP = tempfile.TemporaryDirectory()
comune.LAVORO = Path(TEMP.name) / "lavoro"
import montaggio as mo  # noqa: E402
from PIL import Image  # noqa: E402

D = Path(TEMP.name)


def ff(*args):
    r = subprocess.run([mo.FFMPEG, "-v", "error", "-y", *map(str, args)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout


def barre(nome, fotogrammi, w=64, h=48, fps=30, base=0, audio=False):
    """Un video in cui ogni fotogramma porta scritto il suo numero con 8 strisce bianche o nere."""
    p = D / nome
    suono = ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"] if audio else []
    ff("-f", "lavfi", "-i", f"color=black:s={w}x{h}:r={fps},format=yuv420p,geq=lum='if(mod(floor((N+{base})/pow(2,floor("
       "X*8/W))),2),220,30)':cb=128:cr=128", *suono, "-frames:v", fotogrammi, *(["-shortest", "-c:a", "aac"] if audio
       else []), "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-color_range", "tv", p)
    return p


def numeri(p):
    """Rilegge il numero scritto su ogni fotogramma."""
    d = mo.leggi(p)
    r = subprocess.run([mo.FFMPEG, "-v", "error", "-i", str(p), "-vf", "extractplanes=y,scale=8:1:flags=area", "-f",
                        "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True)
    assert r.returncode == 0, r.stderr
    assert len(r.stdout) == d["fotogrammi"] * 8, (len(r.stdout), d)
    return [sum((r.stdout[i + b] > 125) << b for b in range(8)) for i in range(0, len(r.stdout), 8)]


def va(cosa):
    return asyncio.run(cosa)


class Prove(unittest.TestCase):
    def test_leggi(self):
        d = mo.leggi(barre("a.mp4", 40, audio=True))
        self.assertEqual((d["w"], d["h"], d["fps"], d["fotogrammi"], d["audio"]), (64, 48, 30, 40, True))
        self.assertAlmostEqual(d["secondi"], 40 / 30, delta=0.08)
        with self.assertRaises(mo.Problema):
            (D / "rotto.mp4").write_bytes(b"niente")
            mo.leggi(D / "rotto.mp4")

    def test_leggi_video_girato_dal_telefono(self):
        p = barre("dritto.mp4", 5, 96, 64)
        ff("-display_rotation", "90", "-i", p, "-c", "copy", D / "girato.mp4")
        d = mo.leggi(D / "girato.mp4")
        self.assertEqual((d["w"], d["h"]), (64, 96))

    def test_unisci_taglio_netto(self):
        a, b = barre("u1.mp4", 20), barre("u2.mp4", 15, base=100)
        va(mo.unisci([a, b], D / "u.mp4", (64, 48), 30))
        self.assertEqual(numeri(D / "u.mp4"), [*range(20), *range(100, 115)])

    def test_allunga_senza_fotogramma_doppio(self):
        a, b = barre("l1.mp4", 20), barre("l2.mp4", 15, base=19)
        va(mo.unisci([a, b], D / "l.mp4", (64, 48), 30, togli_primo=True))
        self.assertEqual(numeri(D / "l.mp4"), [*range(34)])

    def test_unisci_con_dissolvenza_e_audio_solo_in_uno(self):
        a, b, c = barre("d1.mp4", 30, audio=True), barre("d2.mp4", 30), barre("d3.mp4", 30, audio=True)
        va(mo.unisci([a, b, c], D / "d.mp4", (64, 48), 30, dissolvenza=0.4))
        d = mo.leggi(D / "d.mp4")
        self.assertEqual(d["fotogrammi"], 90 - 24)
        self.assertTrue(d["audio"])
        self.assertAlmostEqual(self.durata_audio(D / "d.mp4"), 66 / 30, delta=0.08)

    @staticmethod
    def durata_audio(p):
        r = subprocess.run([mo.FFMPEG, "-v", "error", "-i", str(p), "-map", "0:a:0", "-f", "s16le", "-ac", "1", "-ar",
                            "8000", "-"], capture_output=True)
        return len(r.stdout) / 2 / 8000

    def test_unisci_misure_e_velocita_diverse(self):
        a, b = barre("m1.mp4", 24, 96, 54, fps=24), barre("m2.mp4", 30, 64, 48)
        va(mo.unisci([a, b], D / "m.mp4", (96, 54), 30))
        d = mo.leggi(D / "m.mp4")
        self.assertEqual((d["w"], d["h"], d["fps"]), (96, 54, 30))
        self.assertIn(d["fotogrammi"], (59, 60, 61))

    def test_metti_audio(self):
        v = barre("s.mp4", 60)
        for nome, secondi in (("corto.wav", 1), ("lungo.wav", 5)):
            ff("-f", "lavfi", "-i", f"sine=frequency=300:duration={secondi}", D / nome)
            va(mo.metti_audio(v, D / nome, D / "s2.mp4"))
            self.assertAlmostEqual(self.durata_audio(D / "s2.mp4"), 2, delta=0.08)
            self.assertEqual(numeri(D / "s2.mp4"), [*range(60)])

    def test_tagli(self):
        for n in (1, 30, 31, 32, 60, 97, 161, 300, 900):
            t = mo.tagli(n)
            self.assertEqual(t[0], 0)
            if n > mo.PEZZO:
                self.assertEqual(t[-1] + mo.PEZZO, n)
            for x, y in zip(t, t[1:]):
                self.assertGreaterEqual(x + mo.PEZZO - y, mo.SOVRAPPOSTI, (n, t))

    def test_4k_giro_completo(self):
        """Tagliare e ricucire deve ridare gli stessi fotogrammi, nello stesso ordine, con l'audio."""
        for n in (20, 31, 32, 60, 97, 161):
            v = barre(f"k{n}.mp4", n, 96, 54, audio=True)
            c = mo.cartella_lavoro()
            pezzi, totale = va(mo.taglia_per_4k(v, "orizzontale", 30, c))
            self.assertEqual(totale, n)
            for p, _ in pezzi:
                self.assertEqual(mo.leggi(p)["fotogrammi"], mo.PEZZO)
            va(mo.ricuci_4k([p for p, _ in pezzi], [i for _, i in pezzi], totale, (1280, 720), 30, v, D / "k.mp4"))
            d = mo.leggi(D / "k.mp4")
            self.assertEqual((d["w"], d["h"], d["fotogrammi"], d["audio"]), (1280, 720, n, True))
            self.assertEqual(numeri(D / "k.mp4"), [*range(n)])

    def test_ultimo_fotogramma_e_copertina(self):
        v = barre("x.mp4", 50)
        va(mo.ultimo_fotogramma(v, D / "x.png"))
        with Image.open(D / "x.png") as im:
            strisce = im.convert("L").resize((8, 1), Image.BOX)
            self.assertEqual(sum((strisce.getpixel((b, 0)) > 125) << b for b in range(8)), 49)
        va(mo.copertina(v, D / "x.jpg"))
        with Image.open(D / "x.jpg") as im:
            self.assertEqual(max(im.size), 720)

    def test_foto_in_video_e_ritorno(self):
        Image.new("RGB", (300, 500), (200, 40, 40)).save(D / "f.png")
        va(mo.video_da_foto(D / "f.png", D / "f.mp4", mo.misura_piccola("verticale")))
        d = mo.leggi(D / "f.mp4")
        self.assertEqual((d["w"], d["h"], d["fotogrammi"]), (540, 960, mo.PEZZO))
        va(mo.adatta_foto_4k(D / "f.mp4", D / "f4.png", (2160, 3840)))
        with Image.open(D / "f4.png") as im:
            self.assertEqual(im.size, (2160, 3840))
            r, g, b = im.convert("RGB").getpixel((1000, 1000))
        self.assertTrue(abs(r - 200) < 6 and abs(g - 40) < 6 and abs(b - 40) < 6, (r, g, b))

    def test_annulla(self):
        with self.assertRaises(mo.Annullato):
            va(mo.comando([mo.FFMPEG, "-f", "lavfi", "-i", "testsrc=s=640x480:r=30", "-t", "600", "-f", "null", "-"],
                          lambda: True))

    def test_importa_video_hdr_del_telefono(self):
        colori = [(188, 201, 6), (102, 102, 102), (15, 210, 188), (200, 60, 40)]
        im = Image.new("RGB", (320, 180))
        for i, c in enumerate(colori):
            im.paste(c, (i * 80, 0, i * 80 + 80, 180))
        im.save(D / "sdr.png")
        ff("-loop", 1, "-t", 0.3, "-r", 30, "-i", D / "sdr.png", "-vf",
           "format=gbrp,setparams=color_primaries=bt709:color_trc=bt709:colorspace=gbr:range=pc,zscale=t=linear:npl=203,"
           "format=gbrpf32le,zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le", "-c:v", "libx265",
           "-x265-params", "log-level=error", "-crf", 6, "-color_primaries", "bt2020", "-color_trc", "arib-std-b67",
           "-colorspace", "bt2020nc", "-tag:v", "hvc1", D / "hdr.mov")
        self.assertTrue(mo.leggi(D / "hdr.mov")["hdr"])
        va(mo.importa(D / "hdr.mov", D / "hdr.mp4", 10))
        d = mo.leggi(D / "hdr.mp4")
        self.assertEqual((d["w"], d["h"], d["hdr"]), (320, 180, False))
        va(mo.ultimo_fotogramma(D / "hdr.mp4", D / "hdr.png"))
        with Image.open(D / "hdr.png") as im:
            for i, c in enumerate(colori):
                visto = im.convert("RGB").getpixel((i * 80 + 40, 90))
                self.assertTrue(all(abs(a - b) < 16 for a, b in zip(c, visto)), (c, visto))

    def test_importa_rimpicciolisce_oltre_il_4k(self):
        v = barre("grande.mp4", 3, 4096, 2160)
        va(mo.importa(v, D / "g.mp4", 10))
        d = mo.leggi(D / "g.mp4")
        self.assertEqual((d["w"], d["h"], d["fotogrammi"], d["hdr"]), (3840, 2024, 3, False))

    def test_formato(self):
        self.assertEqual([mo.formato_di(*x) for x in ((1920, 1080), (1080, 1920), (1000, 1000), (1000, 1100))],
                         ["orizzontale", "verticale", "quadrato", "quadrato"])


if __name__ == "__main__":
    unittest.main()
