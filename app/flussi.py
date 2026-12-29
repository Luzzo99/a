"""Ricette per il motore, nel formato API di ComfyUI. Qui si costruiscono soltanto: le esegue motore.py."""
from catalogo import EFFETTI_EXTRA, FILE

FPS = 16          # fotogrammi al secondo creati dai motori Wan
FPS_FLUIDO = 30   # dopo aver aggiunto i fotogrammi intermedi: lo standard di telefoni e social
FPS_SONORO = 24
DURATE = {"3": 49, "5": 81}  # il motore vuole 4n+1 fotogrammi
DURATE_SONORO = {"3": 73, "5": 121}  # qui 8n+1

MISURE_FOTO = {"orizzontale": (1280, 720), "verticale": (720, 1280), "quadrato": (1024, 1024)}
MISURE_SCENA = {"orizzontale": (1248, 720), "verticale": (720, 1248), "quadrato": (960, 960)}  # stesse forme dei video
MISURE_4K = {"orizzontale": (3840, 2160), "verticale": (2160, 3840), "quadrato": (2160, 2160)}
_VERTICALE = lambda misure: [(h, w) for w, h in misure]

# Dalla misura migliore alla piu' leggera: se la memoria non basta si scende di un gradino.
_VELOCE = [(832, 480), (640, 368), (512, 288)]
_MASSIMA = [(832, 480), (640, 368), (480, 272)]
_SONORO = [(1280, 704), (1024, 576), (768, 448)]
MISURE_VIDEO = {
    "veloce": {"orizzontale": _VELOCE, "verticale": _VERTICALE(_VELOCE), "quadrato": [(640, 640), (480, 480), (384, 384)]},
    "massima": {"orizzontale": _MASSIMA, "verticale": _VERTICALE(_MASSIMA), "quadrato": [(640, 640), (480, 480), (368, 368)]},
    "sonoro": {"orizzontale": _SONORO, "verticale": _VERTICALE(_SONORO), "quadrato": [(896, 896), (768, 768), (576, 576)]},
}


def N(classe, **ingressi):
    return {"class_type": classe, "inputs": ingressi}


def _nome(chiave):
    return FILE[chiave].nome


def _unet(chiave):
    return N("UNETLoader", unet_name=_nome(chiave), weight_dtype="default")


def _vae(chiave):
    return N("VAELoader", vae_name=_nome(chiave))


def _clip(chiave, tipo):
    return N("CLIPLoader", clip_name=_nome(chiave), type=tipo, device="default")


def _lora(modello, nome, forza=1.0):
    return N("LoraLoaderModelOnly", model=modello, lora_name=nome, strength_model=forza)


def _salva_video(immagini, fps, audio=None, crf=12):
    crea = N("CreateVideo", images=immagini, fps=float(fps))
    if audio:
        crea["inputs"]["audio"] = audio
    return {"crea": crea, "salva": N("SaveVideo", **{
        "video": ["crea", 0], "filename_prefix": "studio", "format": "mp4", "format.codec": "h264",
        "format.codec.encoding": "re-encode", "format.codec.encoding.crf": float(crf)})}


def _salva_foto(immagini):
    return {"salva": N("SaveImage", images=immagini, filename_prefix="studio")}


def _fluido(g, immagini, fluido):
    """Aggiunge un fotogramma intermedio tra uno e l'altro; restituisce immagini e velocita'."""
    if not fluido:
        return immagini, FPS
    g["rife"] = N("FrameInterpolationModelLoader", model_name=_nome("rife"))
    g["inter"] = N("FrameInterpolate", interp_model=["rife", 0], images=immagini, multiplier=2)
    return ["inter", 0], FPS_FLUIDO


def fotogrammi_finali(fotogrammi, fluido=True):
    return (fotogrammi - 1) * 2 + 1 if fluido else fotogrammi


# ---------------------------------------------------------------- testi

def scrivi(richieste, seme, temperatura=0.7):
    """richieste = {nome: (istruzioni, domanda, lunghezza massima)}; la risposta esce dal nodo con quel nome."""
    g = {"clip": _clip("qwen", "lumina2")}  # stessi ingressi di foto(): il modello resta in memoria
    for nome, (istruzioni, domanda, massimo) in richieste.items():
        g["testo_" + nome] = N("TextGenerateV2", **{
            "clip": ["clip", 0], "prompt": domanda, "system_prompt": istruzioni, "max_length": massimo,
            "sampling_mode": "on", "sampling_mode.temperature": temperatura, "sampling_mode.top_k": 20,
            "sampling_mode.top_p": 0.8, "sampling_mode.min_p": 0.0, "sampling_mode.repetition_penalty": 1.05,
            "sampling_mode.presence_penalty": 0.0, "sampling_mode.seed": seme, "thinking": False,
            "use_default_template": True, "mtp": "auto"})
        g[nome] = N("PreviewAny", source=["testo_" + nome, 0])
    return g


# ---------------------------------------------------------------- immagini

def foto(prompt, misura, seme):
    w, h = misura
    return {
        "clip": _clip("qwen", "lumina2"),
        "pos": N("CLIPTextEncode", clip=["clip", 0], text=prompt),
        "neg": N("ConditioningZeroOut", conditioning=["pos", 0]),
        "unet": _unet("zimage"),
        "shift": N("ModelSamplingAuraFlow", model=["unet", 0], shift=3.0),
        "lat": N("EmptySD3LatentImage", width=w, height=h, batch_size=1),
        "ks": N("KSampler", model=["shift", 0], positive=["pos", 0], negative=["neg", 0], latent_image=["lat", 0],
                seed=seme, steps=8, cfg=1.0, sampler_name="res_multistep", scheduler="simple", denoise=1.0),
        "vae": _vae("zvae"),
        "dec": N("VAEDecode", samples=["ks", 0], vae=["vae", 0]),
        **_salva_foto(["dec", 0]),
    }


def ritocco(prompt, misura, seme, immagini):
    """Cambia o combina una o piu' foto (gia' ridimensionate a multipli di 16)."""
    w, h = misura
    g = {
        "clip": _clip("qwen", "flux2"),
        "pos": N("CLIPTextEncode", clip=["clip", 0], text=prompt),
        "vae": _vae("kvae"),
        "unet": _unet("klein"),
        "lat": N("EmptyFlux2LatentImage", width=w, height=h, batch_size=1),
        "caso": N("RandomNoise", noise_seed=seme),
        "camp": N("KSamplerSelect", sampler_name="euler"),
        "sig": N("Flux2Scheduler", steps=4, width=w, height=h),
    }
    testo = ["pos", 0]
    for i, nome in enumerate(immagini):
        g[f"foto{i}"] = N("LoadImage", image=nome)
        g[f"cod{i}"] = N("VAEEncode", pixels=[f"foto{i}", 0], vae=["vae", 0])
        g[f"rif{i}"] = N("ReferenceLatent", conditioning=testo, latent=[f"cod{i}", 0])
        testo = [f"rif{i}", 0]
    g["guida"] = N("BasicGuider", model=["unet", 0], conditioning=testo)
    g["ks"] = N("SamplerCustomAdvanced", noise=["caso", 0], guider=["guida", 0], sampler=["camp", 0],
                sigmas=["sig", 0], latent_image=["lat", 0])
    g["dec"] = N("VAEDecode", samples=["ks", 0], vae=["vae", 0])
    return g | _salva_foto(["dec", 0])


# ---------------------------------------------------------------- video

def _decodifica(campione, piastrella):
    # temporal_size enorme = nessun taglio nel tempo: altrimenti si vede uno scatto a meta' video
    return N("VAEDecodeTiled", samples=campione, vae=["vae", 0], tile_size=piastrella, overlap=piastrella // 4,
             temporal_size=4096, temporal_overlap=8)


def _testo_wan(prompt):
    return {
        "clip": _clip("umt5", "wan"),
        "pos": N("CLIPTextEncode", clip=["clip", 0], text=prompt),
        "neg": N("ConditioningZeroOut", conditioning=["pos", 0]),
        "vae": _vae("wvae"),
    }


def video_veloce(prompt, misura, fotogrammi, seme, immagine, finale=None, fluido=True, piastrella=512):
    """Motore leggero: 4 passaggi, parte sempre da un'immagine."""
    w, h = misura
    g = _testo_wan(prompt) | {
        "foto": N("LoadImage", image=immagine),
        "cv": N("CLIPVisionLoader", clip_name=_nome("clipv")),
        "cve": N("CLIPVisionEncode", clip_vision=["cv", 0], image=["foto", 0], crop="none"),
        "base": N("WanFunInpaintToVideo", positive=["pos", 0], negative=["neg", 0], vae=["vae", 0], width=w, height=h,
                  length=fotogrammi, batch_size=1, clip_vision_output=["cve", 0], start_image=["foto", 0]),
        "unet": _unet("wan13"),
        "lora": _lora(["unet", 0], _nome("rcm")),
        "shift": N("ModelSamplingSD3", model=["lora", 0], shift=5.0),
        "ks": N("KSampler", model=["shift", 0], positive=["base", 0], negative=["base", 1], latent_image=["base", 2],
                seed=seme, steps=4, cfg=1.0, sampler_name="lcm", scheduler="simple", denoise=1.0),
        "dec": _decodifica(["ks", 0], piastrella),
    }
    if finale:
        g["fine"] = N("LoadImage", image=finale)
        g["base"]["inputs"]["end_image"] = ["fine", 0]
    immagini, fps = _fluido(g, ["dec", 0], fluido)
    return g | _salva_video(immagini, fps)


def video_massimo(prompt, misura, fotogrammi, seme, immagine, finale=None, fluido=True, piastrella=512, speciale=None):
    """Motore grande in due meta': la prima decide il movimento, la seconda rifinisce."""
    w, h = misura
    g = _testo_wan(prompt) | {
        "foto": N("LoadImage", image=immagine),
        "base": N("WanFirstLastFrameToVideo" if finale else "WanImageToVideo", positive=["pos", 0],
                  negative=["neg", 0], vae=["vae", 0], width=w, height=h, length=fotogrammi, batch_size=1,
                  start_image=["foto", 0]),
    }
    if finale:
        g["fine"] = N("LoadImage", image=finale)
        g["base"]["inputs"]["end_image"] = ["fine", 0]
    for lato, meta in (("h", "high"), ("l", "low")):
        g["unet" + lato] = _unet("wan22" + lato)
        g["lora" + lato] = _lora(["unet" + lato, 0], _nome("luce" + lato))
        modello = ["lora" + lato, 0]
        if speciale:
            g["fx" + lato] = _lora(modello, _nome(f"fx_{speciale}_{meta}"))
            modello = ["fx" + lato, 0]
        g["shift" + lato] = N("ModelSamplingSD3", model=modello, shift=5.0)
    comuni = dict(positive=["base", 0], negative=["base", 1], steps=4, cfg=1.0, sampler_name="euler", scheduler="simple")
    g["ks1"] = N("KSamplerAdvanced", model=["shifth", 0], add_noise="enable", noise_seed=seme, latent_image=["base", 2],
                 start_at_step=0, end_at_step=2, return_with_leftover_noise="enable", **comuni)
    g["ks2"] = N("KSamplerAdvanced", model=["shiftl", 0], add_noise="disable", noise_seed=0, latent_image=["ks1", 0],
                 start_at_step=2, end_at_step=4, return_with_leftover_noise="disable", **comuni)
    g["dec"] = _decodifica(["ks2", 0], piastrella)
    immagini, fps = _fluido(g, ["dec", 0], fluido)
    return g | _salva_video(immagini, fps)


def parola_speciale(id_):
    """La parola che accende un effetto speciale: va scritta nel testo."""
    return EFFETTI_EXTRA[id_][0] if id_ in EFFETTI_EXTRA else ""


def video_sonoro(prompt, misura, fotogrammi, seme, immagine=None, piastrella=512):
    """Motore con l'audio: prima a meta' misura, poi raddoppia e rifinisce."""
    w, h = misura
    g = {
        "clip": N("DualCLIPLoader", clip_name1=_nome("gemma"), clip_name2=_nome("ltxt"), type="ltxv", device="default"),
        "pos": N("CLIPTextEncode", clip=["clip", 0], text=prompt),
        "neg": N("ConditioningZeroOut", conditioning=["pos", 0]),
        "cond": N("LTXVConditioning", positive=["pos", 0], negative=["neg", 0], frame_rate=float(FPS_SONORO)),
        "unet": _unet("ltx"),
        "vae": _vae("ltxv"),
        "avae": _vae("ltxa"),
        "ups": N("LatentUpscaleModelLoader", model_name=_nome("ltxu")),
        "camp": N("KSamplerSelect", sampler_name="euler"),
        "lat": N("EmptyLTXVLatentVideo", width=w // 2, height=h // 2, length=fotogrammi, batch_size=1),
        "alat": N("LTXVEmptyLatentAudio", frames_number=fotogrammi, frame_rate=FPS_SONORO, batch_size=1,
                  audio_vae=["avae", 0]),
        "sig1": N("ManualSigmas", sigmas="1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0"),
        "sig2": N("ManualSigmas", sigmas="0.909375, 0.725, 0.421875, 0.0"),
    }
    video = ["lat", 0]
    if immagine:
        g["foto"] = N("LoadImage", image=immagine)
        g["prep"] = N("LTXVPreprocess", image=["foto", 0], img_compression=18)
        g["ini1"] = N("LTXVImgToVideoInplace", vae=["vae", 0], image=["prep", 0], latent=video, strength=0.7, bypass=False)
        video = ["ini1", 0]

    def giro(n, cond, video, audio, sigma, seme):
        g[f"av{n}"] = N("LTXVConcatAVLatent", video_latent=video, audio_latent=audio)
        g[f"guida{n}"] = N("CFGGuider", model=["unet", 0], positive=[cond, 0], negative=[cond, 1], cfg=1.0)
        g[f"caso{n}"] = N("RandomNoise", noise_seed=seme)
        g[f"ks{n}"] = N("SamplerCustomAdvanced", noise=[f"caso{n}", 0], guider=[f"guida{n}", 0], sampler=["camp", 0],
                        sigmas=[sigma, 0], latent_image=[f"av{n}", 0])
        g[f"sep{n}"] = N("LTXVSeparateAVLatent", av_latent=[f"ks{n}", 0])

    giro(1, "cond", video, ["alat", 0], "sig1", seme)
    g["ritaglia"] = N("LTXVCropGuides", positive=["cond", 0], negative=["cond", 1], latent=["sep1", 0])
    g["raddoppia"] = N("LTXVLatentUpsampler", samples=["sep1", 0], upscale_model=["ups", 0], vae=["vae", 0])
    video = ["raddoppia", 0]
    if immagine:
        g["ini2"] = N("LTXVImgToVideoInplace", vae=["vae", 0], image=["prep", 0], latent=video, strength=1.0, bypass=False)
        video = ["ini2", 0]
    giro(2, "ritaglia", video, ["sep1", 1], "sig2", seme + 1)
    g["dec"] = N("VAEDecodeTiled", samples=["sep2", 0], vae=["vae", 0], tile_size=piastrella, overlap=64,
                 temporal_size=4096, temporal_overlap=4)
    g["adec"] = N("LTXVAudioVAEDecode", samples=["sep2", 1], audio_vae=["avae", 0])
    return g | _salva_video(["dec", 0], FPS_SONORO, ["adec", 0])


def ingrandisci(video, seme):
    """Ridisegna in 4K un pezzo corto (al massimo 31 fotogrammi, 960x540)."""
    g = {
        "carica": N("LoadVideo", file=video),
        "pezzi": N("GetVideoComponents", video=["carica", 0]),
        "unet": _unet("relay"),
        "vae": _vae("rvae"),
        "cond": N("RelayVSRConditioning", model=["unet", 0], images=["pezzi", 0]),
        "ks": N("KSampler", model=["unet", 0], positive=["cond", 0], negative=["cond", 0], latent_image=["cond", 1],
                seed=seme, steps=1, cfg=1.0, sampler_name="euler", scheduler="simple", denoise=1.0),
        "dec": N("VSRDecode", vae=["vae", 0], samples=["ks", 0], images=["pezzi", 0], detail=1.0),
    }
    g |= _salva_video(["dec", 0], 30, crf=10)
    g["crea"]["inputs"]["fps"] = ["pezzi", 2]
    return g


# ---------------------------------------------------------------- audio

def suono(prompt, secondi, seme, musica=False):
    return {
        "ckpt": N("CheckpointLoaderSimple", ckpt_name=_nome("musica" if musica else "sfx")),
        "clip": _clip("t5g", "stable_audio"),
        "pos": N("CLIPTextEncode", clip=["clip", 0], text=(
            "TrackType: Music, VocalType: Instrumental, " if musica else "TrackType: SFX, ") + prompt),
        "neg": N("ConditioningZeroOut", conditioning=["pos", 0]),
        "lat": N("EmptyLatentAudio", seconds=float(secondi), batch_size=1),
        "ks": N("KSampler", model=["ckpt", 0], positive=["pos", 0], negative=["neg", 0], latent_image=["lat", 0],
                seed=seme, steps=8, cfg=1.0, sampler_name="lcm", scheduler="simple", denoise=1.0),
        "dec": N("VAEDecodeAudio", samples=["ks", 0], vae=["ckpt", 2]),
        "salva": N("SaveAudioAdvanced", audio=["dec", 0], filename_prefix="studio", format="flac"),
    }


# ---------------------------------------------------------------- prove automatiche

def finto(genere, misura=(64, 64), fotogrammi=1, seme=0, fps=FPS_FLUIDO, audio=False):
    """Stesso percorso delle ricette vere, ma senza modelli: serve ai collaudi."""
    w, h = misura
    g = {"img": N("EmptyImage", width=w, height=h, batch_size=fotogrammi, color=seme % 0xFFFFFF)}
    if genere == "foto":
        return g | _salva_foto(["img", 0])
    if genere == "suono":
        return {"dec": N("EmptyAudio", duration=float(fotogrammi), sample_rate=44100, channels=2),
                "salva": N("SaveAudioAdvanced", audio=["dec", 0], filename_prefix="studio", format="flac")}
    if audio:
        g["dec"] = N("EmptyAudio", duration=fotogrammi / fps, sample_rate=44100, channels=2)
    return g | _salva_video(["img", 0], fps, ["dec", 0] if audio else None)
