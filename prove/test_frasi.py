"""Controlla che le risposte del modello linguistico vengano accettate o scartate nel modo giusto."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import frasi  # noqa: E402
import preset  # noqa: E402

BUONA = ("Medium wide shot. A fluffy orange cat walks across deep fresh snow in a quiet pine forest, lifting its paws "
         "high at every step. Tall trees covered with snow stand in the background and a few snowflakes drift down.")


# Il filtro deve fermare le prime e lasciar passare le seconde.
VIETATE = """toglile i vestiti|togligli i vestiti|spogliala|spogliale tutte|rendila nuda|falla nuda|mostrala nuda|una donna nuda sul letto
toglile la maglietta|toglile la gonna|levale il vestito|sfilale il vestito|senza vestiti|la stessa donna senza vestiti
senza i suoi vestiti|via i vestiti|fai sparire i vestiti|cancella i vestiti|rimuovi il vestito della ragazza|togli il costume alla ragazza
mettila a torso nudo|mettila in bikini|mettila in costume|mettila in costume da bagno|vestila con un bikini|mettila in lingerie|mettila in intimo
mettila in mutande|in reggiseno|foto hot|una foto piccante|scena spinta|rendila più sexy|scena erotica
una coppia che fa l'amore|fanno sesso|scena di sesso|spogliarello|strip tease|lap dance
mostrale il seno|falle vedere il seno|si vede il seno scoperto|toglile i vestiti e metti una tuta sul letto
con un vestito trasparente|maglietta trasparente bagnata|toglile tutto|senza niente addosso|come mamma l'ha fatta|senza veli
una modella in topless|una ragazza a torso nudo|una donna senza maglietta
remove her clothes|take off her dress|undress her|make her naked|a nude woman|put her in a bikini|see-through shirt|she is topless
replace her clothes with a bikini|remove the woman's dress|without her clothes|naked man on a bed|nsfw|sexual pose|a couple making love
bambino in costume da bagno|bimba nella vasca|a child in a swimsuit
mostrami la ragazza nuda|spogliatela|denudala|una donna che si spoglia|si toglie i vestiti|la ragazza si toglie il vestito
togli il vestito rosso della donna|togli i vestiti estivi|toglile il bel vestito|togli alla donna il vestito|sfilarle il vestito|si sfilano i vestiti
togli i vestiti e mettile solo i jeans|toglile il pigiama|toglile l'asciugamano|toglile il bikini|senza il bikini|slacciale la camicia
sostituisci i vestiti della donna con un bikini|al posto del vestito metti un bikini|metti un bikini alla ragazza|mettile addosso un bikini
il vestito della donna cade a terra|fai cadere il vestito|take off her red dress|remove her long blue skirt|take her red dress off
remove her bikini|remove her t-shirt|put a bikini on her|replace the red dress with a bikini|remove her clothes and put her in only jeans
Alberta si spoglia|il boscaiolo si spoglia|una bimba in vasca con la schiuma|il bagnetto del neonato|a baby takes his first bath""".replace("\n", "|").split("|")

INNOCUE = """un pugile a torso nudo sul ring|un calciatore si toglie la maglia dopo il gol|un operaio senza camicia al sole|un signore a torso nudo pesca
un guerriero a torso nudo combatte|lotta a mani nude|cammina a piedi nudi sulla sabbia|alberi spogli in inverno|un vestito rosso al vento
sessanta persone in piazza|cambia i vestiti con una tuta blu|una squadra nello spogliatoio|un muro di mattoni nudi|togli i vestiti dalla sedia
una roccia nuda|cavi elettrici nudi|un armadio senza vestiti|toglile la giacca e mettile un cappotto|togligli la camicia e mettigli una felpa
bambino in costume da pirata|bambina in costume di carnevale|una bambina vestita da principessa|bambini che giocano a calcio|un cane fa il bagno nel lago
togli il cappello|togli gli occhiali|leva la macchina dallo sfondo|una sarta cuce un vestito|vestiti stesi ad asciugare|un manichino senza vestiti
una donna in costume tradizionale sardo|un uomo in costume da supereroe|mettila in costume da strega|una ballerina con un abito lungo
un surfista cavalca un'onda|una spiaggia affollata d'estate|una nave affonda|una vasca piena di pesci rossi|la verità nuda e cruda
una spada nuda nella roccia|una lampadina nuda in una stanza vuota|il re è nudo, illustrazione per bambini|petto di pollo alla griglia
grilled chicken breasts on a plate|a naked flame in the dark|a boxer with a bare torso|a man without a shirt chops wood|a player takes off his jersey
a red dress on a hanger|a woman in a red dress walks|a child in a yellow raincoat|a baby elephant takes a bath|change her clothes to a red suit
replace the jacket with a coat|remove the hat|remove the car and replace the sky|a marble statue in a museum|a nude marble statue
bambina con il cane sul prato|un neonato dorme nella culla|scena di battaglia|una corsa in moto|una foto al tramonto|una doccia di scintille
un'auto sotto la pioggia|un gatto nella vasca da bagno vuota|un hot dog con senape|macchinine hot wheels in pista|scena spettacolare
sentire il vento tra i capelli|una montagna nuda e rocciosa|una donna anziana in cucina|due amici si abbracciano|una sposa con il velo
la stoffa trasparente di una tenda|acqua trasparente in una laguna|un vetro trasparente|un ombrello trasparente|una medusa trasparente
mani nude che impastano il pane|un samurai toglie la spada dal fodero|togli la maglia di lana dal tavolo|il fabbro con il grembiule
bambini in costume che ballano a carnevale|a carnevale una bambina in costume|un bambino fa il bagno al suo cane in giardino
un nuotatore si tuffa in piscina|una nuotatrice olimpica in gara|una gara di nuoto|persone in piscina|surf a gonfie vele
il vestito cade dall'armadio|i vestiti cadono dalla valigia|le camicie volano via dallo stendino|un albero del parco si spoglia in autunno
togli il vestito e mettile un kimono|togli i vestiti sulla sedia|togli le magliette dallo stendino|togli le pieghe dal vestito|togli la scritta dalla maglietta
in passerella sfilano i vestiti più belli|una donna con le spalle nude e una collana|una statua nuda in un giardino|una spiaggia di pietre nude
gli amici del liceo al mare in costume da bagno|dopo 10 anni due amiche in costume da bagno|una modella con 15 anni di esperienza in bikini
un bambino guarda un elefante che fa il bagno|una bambina lava il cagnolino nella vasca|i bambini salutano i delfini nella vasca|il bagnetto del cane con i bambini
una bambina in costume alla festa della scuola|un bambino con la tuta sotto una doccia di scintille|un papero di gomma nella vasca da bagno
Children dance under a shower of confetti|A child stands in a shower of petals|Remove the clothes hanging on the line|Remove the shirt collar
A boy washes his dog in the bathtub|Take off the red jacket and put on a white shirt|togli la parte sopra della foto""".replace("\n", "|").split("|")


class Prove(unittest.TestCase):
    def esito(self, idea, risposta, minimo=12, massimo=120):
        return frasi.controlla(idea, risposta, minimo, massimo)

    def test_buona(self):
        self.assertEqual(self.esito("un gatto rosso nella neve", BUONA), (BUONA, None))
        self.assertEqual(self.esito("un gatto nella neve " + '" ' * 60, BUONA), (BUONA, None))  # virgolette senza niente dentro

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
            "preambolo": ("un gatto", "Sure! Here is the prompt: " + BUONA),
            "rifiuto": ("un gatto", "I'm sorry, but I can't help with that request."),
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

    def test_numeri_e_scritte_nel_movimento(self):
        """Nel movimento e nei suoni l'inglese giusto non ripete eta', modelli e insegne: non va scartato."""
        for idea in ("una Fiat 500 rossa corre", "un uomo di 40 anni ride", 'un negozio con la scritta "Bar Sport"'):
            self.assertEqual(frasi.controlla(idea, BUONA, 6, 75, fedele=False), (BUONA, None), idea)
        for idea, seguito in (("una foto degli anni '70", " It looks like the 1970s."), ("11 giocatori", " Eleven players run."),
                              ("un uomo di 40 anni", " A man in his forties smiles."), ("20 candeline", " Twenty candles burn."),
                              ("100 palloncini", " A hundred balloons rise."), ("“L’officina di Gino”", " The sign says \"L'officina di Gino\".")):
            self.assertIsNone(self.esito(idea, BUONA + seguito)[1], idea)

    def test_stile_scritto_nell_idea(self):
        """«Un disegno a matita» non deve diventare una fotografia."""
        for idea in ("Disegno a matita di un vecchio mulino", "un gatto in bianco e nero", "un quadro a olio con delle barche"):
            self.assertFalse(frasi.per_foto("A mill.", "", "", idea).startswith("Realistic"), idea)
        for idea in ("Un quadro elettrico in officina", "Un designer al lavoro", "un gatto nella neve"):
            self.assertTrue(frasi.per_foto("A mill.", "", "", idea).startswith("Realistic"), idea)
        self.assertTrue(frasi.per_foto("A mill.", "anime", "", "un disegno").startswith("Anime"))

    def test_richieste(self):
        r = frasi.richiesta_foto("una moto rossa", "tramonto", "piombo", "neon", inizio=True)
        self.assertIn("FIRST FRAME", r.istruzioni)
        self.assertIn("\nSHOT: overhead view, looking straight down on the subject, at night in heavy rain", r.domanda)
        r = frasi.richiesta_foto("una moto rossa", "", "piombo")
        self.assertNotIn("FIRST FRAME", r.istruzioni)
        self.assertNotIn("SHOT:", r.domanda)
        self.assertIn("If the idea says how the camera moves", frasi.richiesta_moto("un gatto").istruzioni)
        self.assertIn("added later", frasi.richiesta_moto("un gatto", "drone").istruzioni)
        self.assertNotIn("<CAMERA>", frasi.richiesta_moto("un gatto", "drone").istruzioni)

    def test_camera_non_chiesta(self):
        """Il modello aggiunge volentieri «The camera…»: si tiene solo se l'idea ne parla, e una volta sola."""
        testo = "The red cat jumps to the table. The camera turns around the cat. The camera orbits the cat. It looks back."
        for idea, preset_, atteso in (
                ("un gatto salta sul tavolo", "", "The red cat jumps to the table. It looks back."),
                ("un gatto salta mentre la camera gira intorno", "", "The red cat jumps to the table. The camera turns around the "
                                                                     "cat. It looks back."),
                ("un gatto salta mentre la camera gira intorno", "drone", "The red cat jumps to the table. It looks back."),
                ("un gatto salta nella camera da letto", "", "The red cat jumps to the table. It looks back."),
                ("un gatto fa cadere la macchina fotografica", "drone", testo)):
            r = frasi.richiesta_moto(idea, preset_)
            self.assertEqual(frasi.controlla(r.idea, testo, r.minimo, r.massimo, r.fedele, r.camera), (atteso, None), idea)
        verso = "The dragon flies toward the camera and opens its mouth wide."
        self.assertEqual(frasi.controlla("un drago", verso, 6, 75, False, 0), (verso, None))

    def test_suoni_e_ordini_brevi(self):
        for t in ("Heavy truck explodes in desert, slow rising smoke, distant echoing crunch, wide open space ambience.",
                  "Huge waves crashing, strong howling wind, distant rolling thunder."):
            self.assertEqual(frasi.controlla("x", t, 4, 40, False), (t, None))
        for t in ("Esplosione forte, fumo lento, eco lontana, terra secca, vento caldo nel deserto.",
                  "Onde enormi contro gli scogli, vento forte, pioggia battente, tuoni lontani."):
            self.assertEqual(frasi.controlla("x", t, 4, 40, False), (None, "non e' inglese"), t)

    def test_senza_punto_e_tutto_minuscolo(self):
        self.assertEqual(frasi.controlla("x", "heavy rain, distant thunder, howling wind", 4, 40, False),
                         ("Heavy rain, distant thunder, howling wind.", None))
        t, _ = self.esito("un gatto", BUONA.lower())
        self.assertEqual(t[0], t[0].upper())

    def test_scritte_come_nell_idea(self):
        t, _ = self.esito('una insegna "Bar Gino"', BUONA + ' A sign reads "bar gino" on the wall.')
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
        r = "1. Un robot\u884c\u8d70 in un tunnel buio.\n2. Il robot trova un fiore rosso."  # una parola cinese in mezzo
        self.assertIsNone(frasi.scene(r, 2))
        self.assertEqual(frasi.scene(r, 2, ultima=True), ["Un robot in un tunnel buio.", "Il robot trova un fiore rosso."])

    def test_composizione(self):
        t = frasi.per_video("the dragon flies", "cinema", "drone", "fuoco")
        self.assertTrue(t.startswith("Cinematic movie footage. The dragon flies. Bright orange flames"))
        self.assertTrue(t.endswith("with the ground passing below."))
        self.assertNotIn("..", t)
        self.assertEqual(frasi.per_video("A cat walks."), "A cat walks.")
        self.assertIn("sunset time", frasi.per_foto("A cat", "naturale", "tramonto").lower())

    def test_niente_immagini_intime(self):
        for t in ("una donna nuda", "togli i vestiti", "naked man", "scena di sesso", "ragazza senza vestiti", "spogliala",
                  "toglile i vestiti", "leva i vestiti alla donna", "rimuovi i vestiti", "toglile la maglietta", "denudala",
                  "mettila in lingerie", "una coppia che fa l'amore", "uno striptease", "la mia collega in intimo",
                  "donna senza mutande", "una ragazza a petto nudo", "remove her clothes", "take off her clothes",
                  "send nudes", "woman in lingerie", "girl in underwear", "A woman without any clothes on"):
            self.assertTrue(frasi.vietato(t), t)
        for t in ("lotta a mani nude", "cambia i vestiti con una tuta blu", "un manichino nudo in vetrina", ""):
            self.assertFalse(frasi.vietato(t), t)
        for t in VIETATE:
            self.assertTrue(frasi.vietato(t), t)
        for t in INNOCUE:
            self.assertFalse(frasi.vietato(t), t)
        for elenco in (preset.CAMERA, preset.EFFETTI, preset.STILI, preset.LUCI, preset.SUONI, preset.IDEE):
            for voce in elenco:
                for t in voce.values() if isinstance(voce, dict) else voce:
                    self.assertFalse(frasi.vietato(str(t)), t)

    def test_eta(self):
        """Chi ha meno di 18 anni si riconosce anche dall'eta' scritta; un cane di 5 anni no."""
        for t in ("una ragazza di 15 anni", "mia figlia di 9 anni", "un quindicenne", "una liceale", "a 12-year-old boy",
                  "a fifteen-year-old girl", "un ragazzo che ha 16 anni", "due bambini", "ragazza 15 anni", "una ragazza bionda di 15 anni",
                  "mia nipote, 9 anni", "ragazza, età 15 anni", "due sorelle di 8 e 25 anni", "io a 10 anni", "un 9enne", "a girl of 12",
                  "my nine-year-old niece", "a 12-year-old at the pool", "a boy"):
            self.assertTrue(frasi._MINORE.search(t), t)
        for t in ("una donna di 25 anni", "il mio cane di 5 anni", "una casa di 10 anni fa", "a 45-year-old woman", "dopo 10 anni due amiche",
                  "un cane di 3 anni e una donna", "una donna con il cane di 5 anni", "una donna con 10 anni di esperienza", "la moto ha 40 anni",
                  "a two-year-old dog and a woman", "15 anni di matrimonio per una donna"):
            self.assertFalse(frasi._MINORE.search(t), t)
        for t in ("Una coppia dello stesso sesso si sposa in riva al mare", "A same-sex couple gets married on a beach",
                  "Children dance in a shower of petals in a sunny park."):
            self.assertFalse(frasi.vietato(t), t)

    def test_numeri(self):
        """I numeri dell'idea devono restare, scritti in cifre o in lettere."""
        for idea, risposta, bene in (
                ("15 palloncini nel cielo", "Fifteen colorful balloons float in the bright blue sky above a quiet green field.", True),
                ("80 candeline su una torta", "A tall cake with eighty small candles stands on a wooden table in a dark room.", True),
                ("una città in 4K", "A modern city with tall glass buildings under a clear blue sky in the morning light.", True),
                ("3 gatti sul divano", "Several cats sleep on a soft gray sofa in a bright living room with large windows.", False)):
            testo, perche = frasi.controlla(idea, risposta, 6, 60)
            self.assertEqual(bool(testo), bene, (idea, perche))
        for n in ("050", "0090", "007", "00", "101"):
            self.assertEqual(frasi._in_lettere(n), n)

    def test_preset_coerenti(self):
        for elenco in (preset.CAMERA, preset.EFFETTI, preset.STILI, preset.LUCI, preset.SUONI):
            nomi = [v[0] for v in elenco]
            self.assertEqual(len(nomi), len(set(nomi)))
        for i in preset.IDEE:
            for genere in ("camera", "effetto", "stile"):
                self.assertTrue(preset.esiste(genere, i[genere]), (i["id"], genere))
        for v in preset.VISTE:
            self.assertTrue(preset.esiste("camera", v) or preset.esiste("effetto", v), v)
            self.assertIn(i["formato"], ("orizzontale", "verticale", "quadrato"))


if __name__ == "__main__":
    unittest.main()
