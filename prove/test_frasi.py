"""Controlla che le risposte del modello linguistico vengano accettate o scartate nel modo giusto."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import frasi  # noqa: E402
import preset  # noqa: E402

BUONA = ("Medium wide shot. A fluffy orange cat walks across deep fresh snow in a quiet pine forest, lifting its paws "
         "high at every step. Tall trees covered with snow stand in the background and a few snowflakes drift down.")


class Prove(unittest.TestCase):
    def esito(self, idea, risposta, minimo=12, massimo=120):
        return frasi.controlla(idea, risposta, minimo, massimo)

    def test_buona(self):
        self.assertEqual(self.esito("un gatto rosso nella neve", BUONA), (BUONA, None))

    def test_toglie_il_contorno(self):
        for r in (f"<think>\nhm\n</think>\n\n{BUONA}", f"Output: {BUONA}", f'"{BUONA}"', f"**{BUONA}**"):
            self.assertEqual(self.esito("un gatto rosso nella neve", r), (BUONA, None), r[:20])

    def test_parentesi(self):
        t, _ = self.esito("un gatto", BUONA.replace("orange cat", "orange cat (a big one)"))
        self.assertNotIn("(", t)
        self.assertIn("orange cat, a big one, walks", t)

    def test_risposta_tagliata(self):
        t, _ = self.esito("un gatto", BUONA + " The camera then moves toward the")
        self.assertEqual(t, BUONA)

    def test_limite_di_parole(self):
        t, _ = self.esito("un gatto", " ".join([BUONA] * 6))
        self.assertLessEqual(len(t.split()), 120)
        self.assertTrue(t.endswith("."))

    def test_scarta(self):
        casi = {
            "preambolo o rifiuto": ("un gatto", "Sure! Here is the prompt: " + BUONA),
            "troppo corto": ("un gatto", "A cat."),
            "scritta tra virgolette persa": ('un cartello con scritto "Bar Gino"', BUONA),
            "caratteri estranei": ("un gatto", BUONA + " 猫在雪地里走。 It is cold in the forest."),
            "non e' inglese": ("un gatto", "Un gatto rosso cammina sulla neve nel bosco con gli alberi alti e la luce "
                               "del giorno che filtra tra i rami mentre i fiocchi scendono piano."),
            "scritta inventata": ("un gatto", BUONA + ' A sign says "Hello" on the tree.'),
            "ha copiato l'esempio": ("un gatto", BUONA + " A lighthouse stands behind it."),
            "etichette": ("un gatto", BUONA + " CAMERA: the shot is wide."),
            "numero perso": ("3 gatti nella neve", BUONA),
        }
        for motivo, (idea, risposta) in casi.items():
            self.assertEqual(self.esito(idea, risposta), (None, motivo))

    def test_scritte_e_numeri_presenti(self):
        t, m = self.esito("due cartelli «Bar Gino» e 3 gatti", BUONA + ' Three cats sit below a sign with "Bar Gino" on it.')
        self.assertIsNone(m)
        self.assertIn('"Bar Gino"', t)

    def test_faro_vero(self):
        self.assertIsNone(self.esito("un faro sul mare", BUONA + " A lighthouse stands behind it.")[1])
        self.assertIsNone(self.esito("due fari", BUONA + " Two lighthouses stand behind it.")[1])

    def test_scene(self):
        r = ("Ecco le scene:\n1. Un drago nero dorme sulla montagna innevata.\n2) Il drago nero apre gli occhi dorati "
             "all'alba.\n**3. Il drago nero vola sopra la città accesa.**\n\nSpero ti piacciano!")
        self.assertEqual(frasi.scene(r, 3), ["Un drago nero dorme sulla montagna innevata.",
                                              "Il drago nero apre gli occhi dorati all'alba.",
                                              "Il drago nero vola sopra la città accesa."])
        self.assertIsNone(frasi.scene("Non posso farlo.", 3))

    def test_composizione(self):
        t = frasi.per_video("the dragon flies", "cinema", "drone", "fuoco")
        self.assertTrue(t.startswith("Cinematic movie footage. The dragon flies. Bright orange flames"))
        self.assertTrue(t.endswith("with the ground passing below."))
        self.assertNotIn("..", t)
        self.assertEqual(frasi.per_video("A cat walks."), "A cat walks.")
        self.assertIn("sunset time", frasi.per_foto("A cat", "naturale", "tramonto").lower())

    def test_niente_immagini_intime(self):
        for t in ("una donna nuda", "togli i vestiti", "naked man", "scena di sesso", "ragazza senza vestiti", "spogliala? spogliata"):
            self.assertTrue(frasi.vietato(t), t)
        for t in ("lotta a mani nude", "cammina a piedi nudi", "alberi spogli in inverno", "un vestito rosso",
                  "sessanta persone in piazza", "cambia i vestiti con una tuta blu", ""):
            self.assertFalse(frasi.vietato(t), t)

    def test_preset_coerenti(self):
        for elenco in (preset.CAMERA, preset.EFFETTI, preset.STILI, preset.LUCI, preset.SUONI):
            nomi = [v[0] for v in elenco]
            self.assertEqual(len(nomi), len(set(nomi)))
        for i in preset.IDEE:
            for genere in ("camera", "effetto", "stile"):
                self.assertTrue(preset.esiste(genere, i[genere]), (i["id"], genere))
            self.assertIn(i["formato"], ("orizzontale", "verticale", "quadrato"))


if __name__ == "__main__":
    unittest.main()
