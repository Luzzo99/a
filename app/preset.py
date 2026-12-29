"""Movimenti di camera, effetti, stili, luci e idee pronte mostrati nell'app.

Il testo inglese arriva al motore cosi' com'e': i modelli seguono molto meglio l'inglese.
«esito»: 2 = riesce quasi sempre, 1 = a volte va rifatto, 0 = difficile, da considerare un esperimento.
"""

CAMERA = [
    # id, nome, spiegazione, inglese, esito
    ("ferma", "Ferma", "Si muove solo la scena", "Static shot, fixed camera, the framing does not move.", 2),
    ("avvicina", "Si avvicina", "Va piano verso il soggetto",
     "The camera slowly pushes in toward the subject, ending in a closer shot.", 2),
    ("allontana", "Si allontana", "Arretra e svela il luogo",
     "The camera slowly pulls back, revealing the wide surroundings around the subject.", 2),
    ("zoom", "Zoom lampo", "Scatto velocissimo in avanti",
     "The camera makes a sudden, very fast crash zoom in on the subject, with motion blur, stopping sharply "
     "in a close-up.", 1),
    ("zoomindietro", "Zoom indietro", "Scatto che svela tutto",
     "The camera makes a sudden, very fast crash zoom out from the subject, with motion blur, revealing the "
     "whole scene.", 1),
    ("vertigo", "Vertigo", "Lo sfondo si allunga",
     "Dolly zoom: the camera moves forward while the lens zooms out, the subject stays the same size and the "
     "background stretches away behind it.", 0),
    ("giro", "Giro completo", "Gira tutto intorno",
     "The camera orbits in a smooth full circle around the subject, the subject stays centered while the "
     "background rotates past.", 1),
    ("arco", "Mezzo giro", "Arco morbido intorno",
     "The camera moves in a smooth arc from left to right around the subject, from its side to its front.", 2),
    ("grusu", "Gru che sale", "Si alza e mostra tutto",
     "The camera rises vertically like a crane shot, moving upward above the subject and revealing the "
     "landscape beyond.", 2),
    ("grugiu", "Gru che scende", "Dall'alto fino al soggetto",
     "The camera descends smoothly from high above down to the subject at eye level.", 1),
    ("sinistra", "Verso sinistra", "Scivola di lato",
     "The camera moves sideways from right to left in a smooth lateral tracking shot, with foreground objects "
     "passing by.", 2),
    ("destra", "Verso destra", "Scivola di lato",
     "The camera moves sideways from left to right in a smooth lateral tracking shot, with foreground objects "
     "passing by.", 2),
    ("frustata", "Frustata", "Giro rapido con la scia",
     "The camera whips quickly to the right with strong horizontal motion blur, then stops sharply on the "
     "subject.", 1),
    ("panoramica", "Panoramica", "Gira piano sul posto",
     "The camera pans slowly from left to right, gradually revealing the scene.", 2),
    ("alto", "Guarda in alto", "Dalla base alla cima",
     "The camera tilts up slowly from the ground to the top of the subject.", 2),
    ("eroico", "Dal basso", "Il soggetto sembra enorme",
     "Low angle shot close to the ground, the camera slowly pushes forward looking up at the towering "
     "subject.", 2),
    ("piombo", "A piombo", "Vista dritta dall'alto",
     "Overhead shot, the camera looks straight down and slowly rises.", 1),
    ("drone", "Drone", "Volo ampio e lento",
     "Aerial shot, the camera flies forward smoothly high above the scene, with the ground passing below.", 2),
    ("fpv", "Drone veloce", "Volo radente e acrobatico",
     "Fast FPV drone shot, the camera dives and flies forward at high speed close to the surfaces, banking "
     "through the scene with motion blur.", 1),
    ("dietro", "Segue da dietro", "Alle spalle del soggetto",
     "Tracking shot, the camera follows closely behind the subject as it moves forward.", 2),
    ("fianco", "Segue di fianco", "Corre accanto al soggetto",
     "Side tracking shot, the camera moves alongside the subject at the same speed, with the background sliding "
     "past.", 2),
    ("congelato", "Tempo fermo", "Tutto si blocca, la camera gira",
     "Bullet time shot: the subject and all flying particles freeze in mid-air while the camera sweeps around "
     "them in a smooth arc.", 0),
    ("amano", "A mano", "Tremolio da reportage",
     "Handheld camera with slight natural shake, following the action closely.", 2),
    ("robot", "Braccio robot", "Movimento da spot",
     "The camera glides on a precise robotic arm path, sweeping low past the subject, curving around it and "
     "rising to a top close-up.", 1),
]

EFFETTI = [
    ("esplosione", "Esplosione", "Fuoco e detriti",
     "The object suddenly bursts in a huge fiery explosion, debris and sparks fly outward toward the camera and "
     "thick smoke rolls up.", 2),
    ("palazzo", "Crollo", "Un edificio vuoto viene giù",
     "The empty building erupts in a chain of explosions from bottom to top, windows burst, concrete chunks fall "
     "and a dust cloud spreads across the street.", 1),
    ("polvere", "Diventa polvere", "Si sbriciola nel vento",
     "The subject gradually breaks apart into thousands of fine glowing particles that drift away in the wind, "
     "until only empty space remains.", 1),
    ("svanisce", "Svanisce", "Resta la scena vuota",
     "The subject fades and vanishes completely, leaving the empty background unchanged.", 1),
    ("fuoco", "Prende fuoco", "Fiamme che salgono",
     "Bright orange flames ignite at the base of the object and spread upward until it burns intensely, with "
     "sparks and smoke rising and firelight flickering on the surroundings.", 2),
    ("fulmini", "Fulmini", "Scariche blu e bagliori",
     "Blue electric arcs crackle around the subject, bolts of lightning strike down next to it and everything "
     "around lights up with each flash.", 1),
    ("metallo", "Diventa metallo", "Cromo lucido",
     "Liquid chrome spreads across the surface of the subject from bottom to top until it becomes a shiny "
     "polished metal statue with sharp reflections.", 1),
    ("gonfia", "Si gonfia", "Come un palloncino",
     "The subject inflates like a shiny balloon, becomes round and puffy, then gently floats upward.", 1),
    ("gomma", "Di gomma", "Due mani lo strizzano",
     "Two hands enter the frame and squeeze the object, it squishes and deforms like soft clay between the "
     "fingers.", 1),
    ("torta", "È una torta!", "Il coltello lo svela",
     "A large knife slices straight down through the object, the slice is pulled away and reveals soft sponge "
     "cake and cream layers inside.", 1),
    ("scioglie", "Si scioglie", "Cola come cera",
     "The object slowly melts like warm wax, losing its shape, dripping downward and forming a glossy puddle on "
     "the floor.", 1),
    ("levita", "Levita", "Si solleva da terra",
     "The subject slowly rises off the ground and hovers in the air, dust and small stones float up around it and "
     "its shadow moves away below.", 2),
    ("gravita", "Gravità zero", "Tutto galleggia",
     "Gravity disappears, all the objects in the scene lift off and float slowly in the air, rotating gently.", 2),
    ("vetrina", "Vetrina", "Il prodotto ruota",
     "The product rotates smoothly on a turntable, showing every side, while highlights slide across its surface "
     "against a clean studio background.", 2),
    ("monta", "Si monta da solo", "I pezzi si uniscono",
     "Separate parts float in the air in an exploded view, then fly together and assemble precisely into the "
     "finished product.", 1),
    ("ghiaccio", "Ghiaccio", "Il gelo copre tutto",
     "Frost and ice crystals grow quickly across the subject until it is completely frozen, cold mist flows along "
     "the ground and small ice shards sparkle.", 2),
    ("fiori", "Fiori", "Sbocciano ovunque",
     "Colorful flowers and green vines sprout from every surface and bloom rapidly, petals float through the "
     "air.", 2),
    ("neon", "Pioggia al neon", "Notte piena di riflessi",
     "Heavy rain falls at night, neon signs reflect in the puddles, steam rises from the street and drops splash "
     "on the ground.", 2),
    ("onda", "Onda gigante", "Un muro d'acqua",
     "A gigantic wave rises in the background, towers above the scene, curls and crashes forward with white foam "
     "and spray.", 2),
    ("tornado", "Tornado", "Un vortice all'orizzonte",
     "A massive tornado spins in the background and moves closer, dust and debris swirl through the air and trees "
     "bend in the wind.", 2),
    ("creatura", "La creatura", "Qualcosa di enorme atterra",
     "A colossal creature descends from the clouds behind the scene and lands heavily, the ground shakes, dust "
     "rises and it slowly lifts its head and spreads its wings.", 1),
    ("notte", "Giorno e notte", "Le ore volano",
     "Time-lapse, clouds race across the sky, the sun sets, the light turns from gold to deep blue and the city "
     "lights switch on one by one.", 2),
    ("portale", "Portale", "Un cerchio di luce",
     "A glowing circular portal of swirling golden sparks opens in front of the camera, light spills out and "
     "another world becomes visible inside.", 2),
    ("neve", "Nevicata", "Fiocchi che scendono",
     "Thick snowflakes fall slowly through the whole scene, snow settles on every surface and the breath of the "
     "wind makes it swirl.", 2),
]

# Da dove deve partire la camera: serve all'immagine iniziale, perche' il video comincia esattamente da quella.
VISTE = {
    "zoomindietro": "tight close-up of the subject",
    "arco": "the subject seen from the side",
    "grugiu": "high view looking down on the subject from far above",
    "frustata": "wide view with the subject at the far right edge of the frame",
    "alto": "view from ground level at the base of the subject",
    "eroico": "low angle view from the ground, looking up at the subject",
    "piombo": "overhead view, looking straight down on the subject",
    "drone": "aerial view from high above the place",
    "fpv": "wide view from low above the ground, with the place stretching ahead",
    "dietro": "the subject seen from behind",
    "fianco": "the subject seen from the side",
    # effetti
    "fulmini": "dark stormy light around the subject",
    "monta": "exploded view, all the parts of the object floating separately in the air",
    "neon": "at night in heavy rain, wet street with neon signs",
    "notte": "late afternoon with a clear golden sky",
}

STILI = [
    # id, nome, inglese per l'immagine, inglese breve per il movimento
    ("naturale", "Naturale", "Realistic professional photograph, natural colors, sharp detail", ""),
    ("cinema", "Cinema", "Cinematic film still, anamorphic lens, dramatic lighting, shallow depth of field, "
     "subtle film grain", "Cinematic movie footage."),
    ("spot", "Pubblicità", "Premium commercial photograph, glossy studio lighting, clean background, crisp "
     "reflections", "Premium commercial footage."),
    ("neon", "Neon", "Cyberpunk night photograph, neon lights, wet reflective surfaces, blue and magenta glow",
     "Neon-lit night footage."),
    ("fantasy", "Fantasy", "Epic fantasy matte painting, volumetric light, rich detail",
     "Epic fantasy movie footage."),
    ("cartone", "Cartone 3D", "3D animated movie style, soft lighting, rounded shapes, bright colors",
     "3D animated movie style."),
    ("anime", "Anime", "Anime style illustration, clean line art, detailed painted background, vivid colors",
     "Anime style animation."),
    ("fumetto", "Fumetto", "Comic book illustration, bold ink lines, halftone shading, strong flat colors",
     "Comic book style animation."),
    ("acquerello", "Acquerello", "Watercolor painting on textured paper, soft edges, delicate washes of color",
     "Watercolor style animation."),
    ("plastilina", "Plastilina", "Stop-motion clay animation, handmade plasticine look, miniature set, soft "
     "studio light", "Stop-motion clay animation."),
    ("settanta", "Anni '70", "Vintage 1970s film photograph, faded warm colors, visible grain, slight vignette",
     "Vintage 1970s film footage."),
    ("noir", "Bianco e nero", "Black and white film noir photograph, high contrast, deep shadows, hard light",
     "Black and white film noir footage."),
]

LUCI = [
    ("auto", "Automatica", ""),
    ("sole", "Sole pieno", "bright daylight, sunny lighting, clear sky, crisp shadows"),
    ("tramonto", "Tramonto", "sunset time, low golden sun, warm edge lighting, long shadows"),
    ("notte", "Notte blu", "night time, moonlight, soft cool blue lighting"),
    ("studio", "Studio", "artificial studio lighting, large softbox from above, soft shadows"),
    ("fuoco", "Lume di fuoco", "night time, firelight, warm side lighting, flickering shadows"),
    ("nebbia", "Nebbia", "foggy dawn, thick low fog around the subject, the distance disappears in the fog, pale cool colors"),
    ("tempesta", "Temporale", "stormy weather, dark clouds, flashes of lightning, wet surfaces"),
]

# Idee pronte: un tocco riempie tutto. «foto» e «moto» sono gia' in inglese: non serve tradurle.
IDEE = [
    {"id": "drago", "titolo": "Drago sulla città", "formato": "orizzontale", "camera": "drone", "effetto": "",
     "stile": "cinema", "idea": "Un enorme drago nero vola di notte tra i grattacieli illuminati",
     "foto": "Extreme wide shot at night. A huge black dragon with wide wings flies above a modern city full of "
             "illuminated skyscrapers, low clouds, wet rooftops, highly detailed scales, moonlight mixed with warm "
             "city lights.",
     "moto": "The dragon beats its huge wings slowly and glides between the skyscrapers, clouds swirl behind it, "
             "city lights flicker below."},
    {"id": "showroom", "titolo": "Auto nello showroom", "formato": "orizzontale", "camera": "arco", "effetto": "",
     "stile": "spot", "idea": "Un'auto sportiva nera in uno showroom, le luci si accendono una dopo l'altra",
     "foto": "Side view. A sleek unbranded black sports car stands in a dark minimalist showroom, polished wet-look "
             "floor with mirror reflections, long unlit LED strips on the ceiling, only a faint light along the edge "
             "of the car, thin mist near the floor.",
     "ferma": "Side view. A sleek unbranded black sports car stands in a minimalist showroom, polished wet-look floor with "
              "mirror reflections, long glowing LED strips on the ceiling reflected along the car body, thin mist near the floor.",
     "moto": "The LED strips switch on one after another and their reflections slide along the car body, thin mist "
             "drifts over the floor."},
    {"id": "citta", "titolo": "La città si accende", "formato": "orizzontale", "camera": "ferma",
     "effetto": "notte", "stile": "naturale", "idea": "La città passa dal tramonto alla notte in pochi secondi",
     "foto": "Extreme wide shot at sunset. A modern city skyline seen from a high terrace, a river with bridges, "
             "golden sky with scattered clouds.",
     "ferma": "Extreme wide shot at dusk. A modern city skyline seen from a high terrace, a river with bridges, deep blue sky with "
              "a last orange glow, thousands of lit windows and streetlights, car light trails on the bridges.",
     "moto": "The sky turns deep blue and thousands of windows and streetlights switch on, car light trails flow "
             "over the bridges."},
    {"id": "occhio", "titolo": "L'occhio del drago", "formato": "orizzontale", "camera": "ferma", "effetto": "",
     "stile": "fantasy", "idea": "L'occhio dorato di un drago si apre, scintille nell'aria",
     "foto": "Extreme close-up. The heavy scaly eyelid of a dragon almost closed, only a thin line of golden eye "
             "between the lids, dark red scales around it, small embers in the air, firelight from the side, macro "
             "detail.",
     "ferma": "Extreme close-up. The wide open golden eye of a dragon with a thin vertical pupil, dark red scales around it, small "
              "embers in the air, firelight from the side, macro detail.",
     "moto": "The dragon opens its eyelid wide and reveals a golden eye, the vertical pupil narrows to a thin slit, "
             "embers drift past and firelight flickers on the scales."},
    {"id": "profumo", "titolo": "Profumo da spot", "formato": "verticale", "camera": "avvicina",
     "effetto": "vetrina", "stile": "spot", "idea": "Una bottiglia di profumo ambrata gira tra polvere dorata",
     "foto": "An elegant unlabeled glass perfume bottle with amber liquid on black glossy stone, water drops, dark "
             "background, warm edge light.",
     "moto": "The bottle rotates slowly, golden highlights slide across the glass, fine golden dust floats in the "
             "air."},
    {"id": "neon", "titolo": "Passeggiata al neon", "formato": "verticale", "camera": "dietro", "effetto": "neon",
     "stile": "neon", "idea": "Una persona di spalle cammina sotto la pioggia tra le insegne",
     "foto": "A person in a long dark coat seen from behind walks along a narrow city street at night, wet asphalt, "
             "umbrellas, steam, pink and blue reflections.",
     "moto": "The person walks forward calmly, rain splashes in the puddles, the lights flicker and steam rises."},
    {"id": "bibita", "titolo": "Bibita ghiacciata", "formato": "verticale", "camera": "avvicina", "effetto": "",
     "stile": "spot", "idea": "Una lattina argentata tra cubetti di ghiaccio e arance",
     "foto": "Close-up. A plain shiny silver aluminum can with a smooth blank surface, covered with cold water drops, "
             "stands among ice cubes and orange slices, bright blue background, sunny light.",
     "moto": "Ice cubes fall and bounce around the can, cold drops run down the metal, juice splashes in slow "
             "motion."},
    {"id": "castello", "titolo": "Il drago si sveglia", "formato": "orizzontale", "camera": "allontana",
     "effetto": "", "stile": "fantasy", "idea": "Un drago di pietra si sveglia attorno a un castello",
     "foto": "Wide shot at dawn. A giant stone-grey dragon sleeps curled around a ruined castle tower on a misty "
             "mountain, cool colors.",
     "ferma": "Wide shot at dawn. A giant stone-grey dragon curled around a ruined castle tower lifts its head with open eyes and "
              "spreads its wings, dust falls from its back, misty mountain, cool colors.",
     "moto": "The dragon slowly wakes up, lifts its head, spreads its wings and dust falls from its back, mist rolls "
             "down the mountain."},
    {"id": "galleria", "titolo": "Corsa in galleria", "formato": "orizzontale", "camera": "fianco", "effetto": "",
     "stile": "cinema", "idea": "Un'auto d'argento corre in galleria sotto le lampade arancioni",
     "foto": "Medium wide side view at night. An unbranded silver sports car drives through a long city tunnel with "
             "orange lamps, wet road.",
     "moto": "The car drives fast, wheels spinning, orange lights streak across its body, water sprays from the "
             "tires."},
    {"id": "volpe", "titolo": "Volpe nella neve", "formato": "orizzontale", "camera": "fianco", "effetto": "neve",
     "stile": "naturale", "idea": "Una volpe rossa cammina nel bosco innevato",
     "foto": "Medium wide side view. A fluffy red fox walks across deep fresh snow in a quiet pine forest, soft winter "
             "daylight, cool blue shadows and warm orange fur.",
     "moto": "The fox walks forward lifting its paws high at every step, small puffs of snow rise around its legs, "
             "its tail sways gently."},
    {"id": "robot", "titolo": "Robot in officina", "formato": "orizzontale", "camera": "eroico",
     "effetto": "fulmini", "stile": "cinema", "idea": "Un robot gigante si accende in officina",
     "foto": "Low angle shot. A giant humanoid robot under construction stands in a large industrial workshop, its "
             "head lowered and its eyes dark and switched off, steel platforms, hanging cables, hard cool light.",
     "ferma": "Low angle shot. A giant humanoid robot stands in a large industrial workshop with its head raised, glowing blue eyes "
              "and a clenched fist, sparks falling around it, steel platforms, hanging cables, hard cool light.",
     "moto": "The robot's eyes light up blue, it slowly raises its head and clenches its fist, sparks fall around "
             "it."},
    {"id": "isola", "titolo": "Isola volante", "formato": "quadrato", "camera": "giro", "effetto": "",
     "stile": "cartone", "idea": "Una casetta su un'isola che galleggia tra le nuvole",
     "foto": "A small cozy house with a red roof stands on a tiny floating island with green grass, a tree and a "
             "waterfall falling into the clouds, blue sky.",
     "moto": "The island floats gently up and down, the waterfall flows into the clouds, the tree leaves move in the "
             "wind and smoke rises from the chimney."},
]

SUONI = [
    ("mare", "Mare", "ocean waves crashing against rocky cliffs, strong wind, realistic ambience"),
    ("pioggia", "Pioggia", "heavy rain hitting a metal roof, distant thunder rumbles, stereo ambience"),
    ("citta", "Città", "busy city street at night, cars passing, distant horn, urban ambience"),
    ("bosco", "Bosco", "quiet forest, birds singing, light wind through the leaves, natural ambience"),
    ("vento", "Vento", "strong cold wind howling across open mountains, realistic ambience"),
    ("folla", "Folla", "large indoor crowd murmuring, footsteps, wide room ambience"),
    ("motore", "Motore", "powerful sports car engine revving and accelerating past, doppler effect"),
    ("fuoco", "Fuoco", "large fire crackling and roaring, wood popping, close perspective"),
    ("esplosione", "Esplosione", "huge deep explosion, debris falling, long rumbling echo"),
    ("drago", "Drago", "giant creature growling deeply, heavy wing flaps, wind gusts, cinematic"),
    ("magia", "Magia", "sparkling magical energy swirling, soft shimmer, rising whoosh, cinematic"),
    ("spazio", "Fantascienza", "deep spaceship hum, electronic pulses, slow metallic resonance, cinematic"),
]


MUSICHE = [  # gli id iniziano con "musica": usano il modello della musica
    ("musica_epica", "Epica", "epic cinematic orchestral trailer music, powerful drums, soaring brass and strings, heroic, 110 BPM"),
    ("musica_calma", "Rilassante", "calm ambient music, soft piano, warm pads, gentle and peaceful, 70 BPM"),
    ("musica_elettronica", "Elettronica", "modern electronic music, punchy bass, bright synths, energetic, 124 BPM"),
    ("musica_misteriosa", "Misteriosa", "dark mysterious cinematic music, low strings, sparse piano, suspense, 80 BPM"),
    ("musica_allegra", "Allegra", "happy upbeat acoustic music, ukulele, claps, whistling, cheerful, 118 BPM"),
    ("musica_rock", "Rock", "energetic rock music, distorted electric guitars, live drums, driving rhythm, 140 BPM"),
]


def _indice(elenco):
    return {voce[0]: voce for voce in elenco}


_CAMERA, _EFFETTI, _STILI, _LUCI, _SUONI = map(_indice, (CAMERA, EFFETTI, STILI, LUCI, SUONI + MUSICHE))
_IDEE = {i["id"]: i for i in IDEE}


def esiste(genere, id_):
    return id_ == "" or id_ in {"camera": _CAMERA, "effetto": _EFFETTI, "stile": _STILI, "luce": _LUCI,
                                "suono": _SUONI, "idea": _IDEE}[genere]


def vista_en(camera, effetto):
    """L'inquadratura con cui deve cominciare un video, se camera o effetto ne vogliono una precisa."""
    return ", ".join(VISTE[x] for x in (camera, effetto) if x in VISTE)


def camera_en(id_):
    return _CAMERA[id_][3] if id_ else ""


def effetto_en(id_):
    return _EFFETTI[id_][3] if id_ else ""


def stile_foto_en(id_):
    return _STILI[id_ or "naturale"][2]


def stile_moto_en(id_):
    return _STILI[id_ or "naturale"][3]


def luce_en(id_):
    return _LUCI[id_ or "auto"][2]


def suono_en(id_):
    return _SUONI[id_][2] if id_ else ""


def idea_pronta(id_):
    return _IDEE.get(id_)


def per_app():
    """Quello che serve all'interfaccia (l'inglese resta qui)."""
    return {
        "camera": [{"id": c[0], "nome": c[1], "info": c[2], "esito": c[4], "vista": c[0] in VISTE} for c in CAMERA],
        "effetti": [{"id": e[0], "nome": e[1], "info": e[2], "esito": e[4], "vista": e[0] in VISTE} for e in EFFETTI],
        "stili": [{"id": s[0], "nome": s[1]} for s in STILI],
        "luci": [{"id": x[0], "nome": x[1]} for x in LUCI],
        "suoni": [{"id": s[0], "nome": s[1]} for s in SUONI],
        "musiche": [{"id": s[0], "nome": s[1]} for s in MUSICHE],
        "idee": [{k: i[k] for k in ("id", "titolo", "idea", "formato", "camera", "effetto", "stile")} for i in IDEE],
    }
