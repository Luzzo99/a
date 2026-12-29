"""Controlla il montaggio con video finti: numero esatto di fotogrammi, giunte, audio, misure, rotazione."""
import array
import asyncio
import math
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import comune  # noqa: E402

TEMP = tempfile.TemporaryDirectory()
comune.LAVORO = Path(TEMP.name) / "lavoro"
import montaggio as mo  # noqa: E402
from PIL import Image, ImageChops, ImageStat  # noqa: E402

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


def istanti(p):
    """A quale fotogramma corrisponde l'istante di ognuno: nessun buco e nessun doppione."""
    r = subprocess.run([mo.FFMPEG, "-i", str(p), "-map", "0:v:0", "-vf", "settb=1/3000,showinfo", "-f", "null", "-"],
                       capture_output=True, text=True)
    fps = mo.leggi(p)["fps"]
    return [round(float(x) * fps) for x in re.findall(r"pts_time:([\d.]+)", r.stderr)]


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
        """Il pezzo nuovo ripete gli ultimi fotogrammi del vecchio: nel risultato ognuno si vede una volta sola."""
        for ripetuti in (1, 9):
            a, b = barre("l1.mp4", 20, fps=24, audio=True), barre("l2.mp4", 25, fps=24, base=20 - ripetuti)
            va(mo.unisci([a, b], D / "l.mp4", (64, 48), 24, dissolvenza=ripetuti / 24))
            self.assertEqual(numeri(D / "l.mp4"), [*range(45 - ripetuti)])
            self.assertEqual(istanti(D / "l.mp4"), [*range(45 - ripetuti)])
            self.assertAlmostEqual(self.durata_audio(D / "l.mp4"), (45 - ripetuti) / 24, delta=0.08)

    def test_coda(self):
        """Gli ultimi fotogrammi, in ordine, alla velocita' del motore; l'ultimo e' sempre quello vero."""
        for nome, quanti, fps, attesi in (("c1.mp4", 60, 24, [*range(51, 60)]), ("c2.mp4", 100, 48, [*range(83, 100, 2)]),
                                          ("c3.mp4", 5, 24, [0] * 4 + [*range(5)])):
            va(mo.coda(barre(nome, quanti, fps=fps), D / "coda" / nome, (64, 48), 24, 9))
            d = mo.leggi(D / "coda" / nome)
            self.assertEqual((numeri(D / "coda" / nome), d["fps"], d["w"]), (attesi, 24, 64))
        v = barre("c4.mp4", 90, fps=30)
        va(mo.coda(v, D / "coda" / "c4.mp4", (96, 64), 24, 9))
        n = numeri(D / "coda" / "c4.mp4")
        self.assertEqual((n[-1], len(n)), (89, 9))
        for forma, attesa in (((1920, 1080), (96, 54)), ((90, 160), (96, 170)), ((3, 2), (96, 64))):
            dritto = va(mo.raddrizza(D / "coda" / "c4.mp4", D / "dritto.mp4", forma))
            d = mo.leggi(dritto)
            self.assertEqual(((d["w"], d["h"]), numeri(dritto)), (attesa, n))
        self.assertLessEqual(abs(n[0] - 79), 1)  # 8/24 di secondo prima dell'ultimo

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

    def test_il_suono_si_sente_dall_inizio_alla_fine(self):
        """Il modello lascia silenzio all'inizio e volumi diversissimi: nel video si deve sentire subito, e bene."""
        v = barre("u.mp4", 90)
        for nome, volume in (("piano.wav", 0.04), ("forte.wav", 7)):  # sine va gia' a un ottavo del massimo
            ff("-f", "lavfi", "-i", f"sine=frequency=700:duration=7,volume={volume},adelay=900:all=1", D / nome)
            va(mo.metti_audio(v, D / nome, D / "u2.mp4"))
            r = subprocess.run([mo.FFMPEG, "-v", "error", "-i", str(D / "u2.mp4"), "-map", "0:a:0", "-f", "s16le", "-ac", "1",
                                "-ar", "8000", "-"], capture_output=True)
            onda = array.array("h", r.stdout)
            self.assertAlmostEqual(len(onda) / 8000, 3, delta=0.08)
            for da in (0.15, 1, 2.2):  # poi comincia a sfumare
                pezzo = onda[int(da * 8000):int(da * 8000) + 800]
                livello = 10 * math.log10(sum(x * x for x in pezzo) / len(pezzo) / 32768 ** 2 + 1e-12)
                self.assertTrue(-20 < livello < -12, (nome, da, livello))
        ff("-f", "lavfi", "-i", "anullsrc=d=4", D / "muto.wav")
        va(mo.metti_audio(v, D / "muto.wav", D / "u3.mp4"))
        self.assertAlmostEqual(self.durata_audio(D / "u3.mp4"), 3, delta=0.08)

    def test_tagli(self):
        for n in (1, 30, 31, 32, 60, 97, 161, 300, 900):
            t = mo.tagli(n)
            self.assertEqual(t[0], 0)
            if n > mo.PEZZO:
                self.assertEqual(t[-1] + mo.PEZZO, n)
            for x, y in zip(t, t[1:]):
                self.assertGreaterEqual(x + mo.PEZZO - y, mo.SOVRAPPOSTI, (n, t))

    def test_misure_4k(self):
        """La forma resta quella dell'originale: una foto 4:3 dell'iPhone non deve perdere le persone ai lati."""
        for (w, h), attesa in {(832, 480): (3840, 2160), (1280, 704): (3840, 2160), (480, 832): (2160, 3840),
                               (1920, 1080): (3840, 2160), (640, 640): (2880, 2880), (1024, 1024): (2880, 2880),
                               (4032, 3024): (3328, 2496), (886, 1920): (1776, 3840)}.items():
            piccola, grande = mo.misure_4k(w, h)
            self.assertEqual(grande, attesa)
            self.assertEqual((piccola[0] * 4, piccola[1] * 4), grande)
            self.assertTrue(mo.in_4k(*grande), grande)
            self.assertLessEqual(grande[0] * grande[1], 3840 * 2160 * 1.01)
            self.assertLess(abs(w / h / (grande[0] / grande[1]) - 1), 0.03)
        self.assertFalse(mo.in_4k(1920, 1080))

    def test_4k_giro_completo(self):
        """Tagliare e ricucire deve ridare gli stessi fotogrammi, nello stesso ordine, con l'audio."""
        misure = ((320, 180), (1280, 720))
        with mock.patch.object(mo, "misure_4k", lambda w, h: misure):
            for n, w in ((20, 96), (31, 96), (32, 96), (60, 96), (97, 96), (161, 96), (250, 96), (97, 640)):
                v = barre(f"k{n}.mp4", n, w, w * 9 // 16, audio=True)
                self.assertEqual(mo._utile(w, w * 9 // 16)[2] > 1.6, w == 640)  # l'ultimo tiene i particolari dell'originale
                c = mo.cartella_lavoro()
                pezzi, totale = va(mo.taglia_per_4k(v, 30, c))
                self.assertEqual(totale, n)
                for p, _ in pezzi:
                    self.assertEqual(mo.leggi(p)["fotogrammi"], mo.PEZZO)
                va(mo.ricuci_4k([p for p, _ in pezzi], [i for _, i in pezzi], totale, 30, v, D / "k.mp4", c))
                d = mo.leggi(D / "k.mp4")
                self.assertEqual((d["w"], d["h"], d["fotogrammi"], d["audio"]), (1280, 720, n, True))
                self.assertEqual(numeri(D / "k.mp4"), [*range(n)])
                self.assertEqual(istanti(D / "k.mp4"), [*range(n)])

    def test_particolari_veri(self):
        """Se l'originale e' piu' ricco di quello che legge il motore, il risultato deve somigliargli."""
        im = Image.effect_noise((640, 360), 30).convert("RGB")
        im.save(D / "vera.png")
        with mock.patch.object(mo, "misure_4k", lambda w, h: ((320, 180), (1280, 720))):
            im.resize((320, 180), Image.LANCZOS).resize((1280, 720), Image.BICUBIC).save(D / "ingrandita.png")
            va(mo.finisci_foto_4k(D / "ingrandita.png", D / "vera.png", D / "finita.png"))
        with Image.open(D / "finita.png") as f, Image.open(D / "ingrandita.png") as i:
            self.assertEqual(f.size, (1280, 720))
            scarto = lambda x: sum(ImageStat.Stat(ImageChops.difference(im, x.convert("RGB").resize(
                (640, 360), Image.LANCZOS))).mean) / 3
            self.assertLess(scarto(f) * 2.5, scarto(i))

    def test_dal_motore_i_particolari_dall_originale_i_colori(self):
        """Con un originale morbido niente doppi bordi: il disegno e' quello del motore, la tinta quella dell'originale."""
        w, h = 1280, 720
        with mock.patch.object(mo, "misure_4k", lambda *_: ((320, 180), (w, h))):
            Image.linear_gradient("L").point(lambda v: 60 + v // 2).resize((426, 240)).convert("RGB").save(D / "morbida.png")
            nitida = Image.new("RGB", (w, h), (140, 90, 90))
            for x in range(0, w, 8):
                nitida.paste((180, 130, 130), (x, 0, x + 4, h))
            nitida.save(D / "nitida.png")
            va(mo.finisci_foto_4k(D / "nitida.png", D / "morbida.png", D / "finita.png"))
        with Image.open(D / "finita.png") as f, Image.open(D / "morbida.png") as o:
            tinte = [x.convert("RGB").resize((8, 6), Image.BOX) for x in (f, o)]
            self.assertLess(max(ImageStat.Stat(ImageChops.difference(*tinte)).mean), 3)
            riga = [f.getpixel((x, 360))[0] for x in range(640, 672)]
            self.assertEqual({round((a - b) / 10) for a, b in zip(riga, riga[4:])}, {-4, 4})

    def test_ultimo_fotogramma_e_copertina(self):
        v = barre("x.mp4", 50)
        va(mo.ultimo_fotogramma(v, D / "x.png"))
        with Image.open(D / "x.png") as im:
            strisce = im.convert("L").resize((8, 1), Image.BOX)
            self.assertEqual(sum((strisce.getpixel((b, 0)) > 125) << b for b in range(8)), 49)
        va(mo.copertina(v, D / "x.jpg"))
        with Image.open(D / "x.jpg") as im:
            self.assertEqual(max(im.size), 720)

    def test_ultimo_fotogramma_con_audio_piu_lungo(self):
        """Nei video scaricati l'audio spesso dura piu' delle immagini."""
        ff("-i", barre("corto.mp4", 40), "-f", "lavfi", "-i", "sine=frequency=440", "-t", 4, "-c:v", "copy", "-c:a", "aac",
           D / "lungo.mp4")
        va(mo.importa(D / "lungo.mp4", D / "lungo2.mp4", 60))
        for f in ("lungo.mp4", "lungo2.mp4"):
            va(mo.ultimo_fotogramma(D / f, D / "u.png"))
            with Image.open(D / "u.png") as im:
                strisce = im.convert("L").resize((8, 1), Image.BOX)
                self.assertEqual(sum((strisce.getpixel((b, 0)) > 125) << b for b in range(8)), 39)
            (D / "u.png").unlink()

    def test_foto_in_video_e_ritorno(self):
        Image.new("RGB", (300, 500), (200, 40, 40)).save(D / "f.png")
        va(mo.video_da_foto(D / "f.png", D / "f.mp4"))
        d = mo.leggi(D / "f.mp4")
        piccola, grande = mo.misure_4k(300, 500)
        self.assertEqual((d["w"], d["h"], d["fotogrammi"]), (*piccola, mo.PEZZO))
        va(mo.finisci_foto_4k(D / "f.mp4", D / "f.png", D / "f4.png"))
        with Image.open(D / "f4.png") as im:
            self.assertEqual(im.size, grande)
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
           "format=gbrpf32le,zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203:agamma=0,format=yuv420p10le", "-c:v", "libx265",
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

    def test_importa_hd_senza_etichette(self):
        """Senza etichette ffmpeg crede che un video HD abbia i colori della vecchia televisione."""
        Image.new("RGB", (1280, 720), (200, 60, 40)).save(D / "rosso.png")
        ff("-loop", 1, "-t", 0.2, "-i", D / "rosso.png", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,"
           "setparams=colorspace=unknown:color_primaries=unknown:color_trc=unknown", "-c:v", "libx264", "-qp", 0, D / "nudo.mp4")
        self.assertFalse(mo.leggi(D / "nudo.mp4")["etichette"])
        va(mo.importa(D / "nudo.mp4", D / "vestito.mp4", 10))
        self.assertTrue(mo.leggi(D / "vestito.mp4")["etichette"])
        va(mo.ultimo_fotogramma(D / "vestito.mp4", D / "vestito.png"))
        with Image.open(D / "vestito.png") as im:
            visto = im.convert("RGB").getpixel((600, 300))
        self.assertTrue(all(abs(a - b) < 6 for a, b in zip((200, 60, 40), visto)), visto)

    def test_il_registro_non_dice_dove_e_stato_girato(self):
        """Se il montaggio non riesce, nel rapporto non devono finire il luogo e il telefono scritti nel video."""
        v, scritto = D / "casa.mov", []
        ff("-i", barre("casa.mp4", 5), "-c", "copy", "-movflags", "use_metadata_tags", "-metadata",
           "com.apple.quicktime.location.ISO6709=+45.4642+009.1900/", "-metadata", "location=+45.4642+009.1900/", v)
        with mock.patch.object(mo, "registra", scritto.append), self.assertRaises(mo.Problema):
            va(mo.importa(v, D / "non-esiste" / "x.mp4", 60))
        self.assertIn("comando non riuscito", scritto[0])
        self.assertNotIn("45.4642", scritto[0])

    def test_velocita(self):
        v = lambda *f: mo.velocita([{"fps": x} for x in f])
        self.assertEqual((v(24, 23.98), v(25, 25), v(24, 25), v(30), v(29.97, 24), v(60)), (24, 25, 30, 30, 30, 30))
        self.assertEqual((v(50), v(50, 25), v(47.95), v(50, 24)), (25, 25, 24, 30))  # a 30 andrebbero a scatti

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
