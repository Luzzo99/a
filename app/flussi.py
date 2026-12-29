"""Ricette per il motore (formato API di ComfyUI) e preset mostrati nell'app."""

NEGATIVO = ("overexposed, static, blurry details, subtitles, text, watermark, worst quality, low quality, "
            "jpeg artifacts, ugly, deformed, extra fingers, poorly drawn hands, poorly drawn face, "
            "disfigured, fused fingers, still picture, messy background, three legs, walking backwards")

STILI = {
    "Nessuno": "",
    "Cinema": "cinematic film still, dramatic lighting, shallow depth of field, film grain",
    "Realistico": "photorealistic, natural light, highly detailed",
    "Neon": "cyberpunk, neon lights, wet streets, night, blue and magenta glow",
    "Pubblicità": "premium product commercial, studio lighting, clean background, glossy",
    "Cartone 3D": "3D animated movie style, soft lighting, colorful, expressive",
    "Anime": "anime style, detailed background, vivid colors",
    "Vecchio film": "vintage 1970s film footage, faded colors, grain",
}
CAMERA = {
    "Libera": "",
    "Ferma": "static camera, locked-off shot",
    "Si avvicina": "camera slowly pushes in towards the subject",
    "Si allontana": "camera slowly pulls back revealing the scene",
    "Gira intorno": "camera orbits around the subject",
    "Segue": "tracking shot, camera follows the subject",
    "Drone": "aerial drone shot, camera flying forward",
    "Panoramica": "slow camera pan from left to right",
    "A mano": "handheld camera, slight natural shake",
}
MISURE = {
    "bozza": {"orizzontale": (512, 288), "verticale": (288, 512), "quadrato": (400, 400)},
    "normale": {"orizzontale": (832, 480), "verticale": (480, 832), "quadrato": (640, 640)},
}
MISURE_FOTO = {"orizzontale": (1280, 720), "verticale": (720, 1280), "quadrato": (1024, 1024)}
MISURE_4K = {"orizzontale": (3840, 2160), "verticale": (2160, 3840), "quadrato": (2160, 2160)}
PASSI = {"bozza": 15, "normale": 28}
FPS = 16
DURATE = {"3": 49, "5": 81}  # il modello vuole 4n+1 fotogrammi


def testo(idea, stile="Nessuno", camera="Libera"):
    return ". ".join(p for p in (idea.strip().rstrip("."), CAMERA[camera], STILI[stile]) if p)


def video(prompt, misura, fotogrammi, passi, seme, immagine=None):
    w, h = misura
    g = {
        "clip": {"class_type": "CLIPLoader", "inputs": {
            "clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors", "type": "wan", "device": "default"}},
        "pos": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["clip", 0], "text": prompt}},
        "neg": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["clip", 0], "text": NEGATIVO}},
        "vae": {"class_type": "VAELoader", "inputs": {"vae_name": "wan_2.1_vae.safetensors"}},
    }
    if immagine:
        modello, shift = "wan2.1_fun_inp_1.3B_bf16.safetensors", 5.0
        g["foto"] = {"class_type": "LoadImage", "inputs": {"image": immagine}}
        g["cv"] = {"class_type": "CLIPVisionLoader", "inputs": {"clip_name": "clip_vision_h.safetensors"}}
        g["cve"] = {"class_type": "CLIPVisionEncode", "inputs": {
            "clip_vision": ["cv", 0], "image": ["foto", 0], "crop": "none"}}
        g["base"] = {"class_type": "WanFunInpaintToVideo", "inputs": {
            "positive": ["pos", 0], "negative": ["neg", 0], "vae": ["vae", 0], "width": w, "height": h,
            "length": fotogrammi, "batch_size": 1, "clip_vision_output": ["cve", 0], "start_image": ["foto", 0]}}
        pos, neg, lat = ["base", 0], ["base", 1], ["base", 2]
    else:
        modello, shift = "wan2.1_t2v_1.3B_fp16.safetensors", 8.0
        g["base"] = {"class_type": "EmptyHunyuanLatentVideo", "inputs": {
            "width": w, "height": h, "length": fotogrammi, "batch_size": 1}}
        pos, neg, lat = ["pos", 0], ["neg", 0], ["base", 0]
    g["unet"] = {"class_type": "UNETLoader", "inputs": {"unet_name": modello, "weight_dtype": "default"}}
    g["shift"] = {"class_type": "ModelSamplingSD3", "inputs": {"model": ["unet", 0], "shift": shift}}
    g["ks"] = {"class_type": "KSampler", "inputs": {
        "model": ["shift", 0], "positive": pos, "negative": neg, "latent_image": lat, "seed": seme,
        "steps": passi, "cfg": 6.0, "sampler_name": "uni_pc", "scheduler": "simple", "denoise": 1.0}}
    g["dec"] = {"class_type": "VAEDecodeTiled", "inputs": {
        "samples": ["ks", 0], "vae": ["vae", 0], "tile_size": 256, "overlap": 64,
        "temporal_size": 64, "temporal_overlap": 8}}
    g.update(salva_video(["dec", 0]))
    return g


def salva_video(immagini):
    return {
        "crea": {"class_type": "CreateVideo", "inputs": {"images": immagini, "fps": float(FPS)}},
        "salva": {"class_type": "SaveVideo", "inputs": {
            "video": ["crea", 0], "filename_prefix": "studio", "format": "mp4", "format.codec": "h264"}},
    }


def foto(prompt, misura, seme):
    w, h = misura
    return {
        "clip": {"class_type": "CLIPLoader", "inputs": {
            "clip_name": "qwen_3_4b_fp8_mixed.safetensors", "type": "lumina2", "device": "default"}},
        "pos": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["clip", 0], "text": prompt}},
        "neg": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["pos", 0]}},
        "unet": {"class_type": "UNETLoader", "inputs": {
            "unet_name": "z_image_turbo_int8_convrot.safetensors", "weight_dtype": "default"}},
        "shift": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["unet", 0], "shift": 3.0}},
        "lat": {"class_type": "EmptySD3LatentImage", "inputs": {"width": w, "height": h, "batch_size": 1}},
        "ks": {"class_type": "KSampler", "inputs": {
            "model": ["shift", 0], "positive": ["pos", 0], "negative": ["neg", 0], "latent_image": ["lat", 0],
            "seed": seme, "steps": 8, "cfg": 1.0, "sampler_name": "res_multistep", "scheduler": "simple",
            "denoise": 1.0}},
        "vae": {"class_type": "VAELoader", "inputs": {"vae_name": "ae.safetensors"}},
        "dec": {"class_type": "VAEDecode", "inputs": {"samples": ["ks", 0], "vae": ["vae", 0]}},
        "salva": {"class_type": "SaveImage", "inputs": {"images": ["dec", 0], "filename_prefix": "studio"}},
    }


def finto(tipo, misura, fotogrammi, seme):
    """Solo per le prove automatiche: stesso percorso, nessun modello."""
    w, h = misura
    g = {"img": {"class_type": "EmptyImage", "inputs": {
        "width": w, "height": h, "batch_size": 1 if tipo == "foto" else fotogrammi, "color": seme % 0xFFFFFF}}}
    if tipo == "foto":
        g["salva"] = {"class_type": "SaveImage", "inputs": {"images": ["img", 0], "filename_prefix": "studio"}}
    else:
        g.update(salva_video(["img", 0]))
    return g
