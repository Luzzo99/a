"""Che cosa si scarica: da dove viene, quanto pesa, a che cosa serve e di che computer ha bisogno."""
from collections import namedtuple
from urllib.parse import quote

import comune

COMFY_VERSIONE = "v0.50.0"
COMFY_ZIP = f"https://github.com/Comfy-Org/ComfyUI/archive/refs/tags/{COMFY_VERSIONE}.zip"
ESRGAN_ZIP = ("https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/"
              "realesrgan-ncnn-vulkan-20220424-windows.zip")
_PYTORCH = "https://download.pytorch.org/whl/cu130/"
RUOTE = [  # PyTorch pesa 2 GB: lo scarica il nostro programma, che sa riprendere da dove era arrivato
    (_PYTORCH + "torch-2.14.1%2Bcu130-cp312-cp312-win_amd64.whl", "torch-2.14.1+cu130-cp312-cp312-win_amd64.whl",
     1990608063, "0a09031e93632d14ef49553acd6211ece3ae9cdc0969a369b8c24e3cc4d15be9"),
    (_PYTORCH + "torchvision-0.29.1%2Bcu130-cp312-cp312-win_amd64.whl",
     "torchvision-0.29.1+cu130-cp312-cp312-win_amd64.whl",
     6566385, "14d3195e5e657fef46d08de0d3470da03a983fa383d8aa279e36e47e95d991c6"),
]
CUDA = "13.0"
COMPONENTI_GB = 8  # spazio che occupano Python, PyTorch, ComfyUI e il resto

File = namedtuple("File", "cartella nome deposito versione percorso byte sha256")


def _f(cartella, deposito, versione, percorso, byte, sha256, nome=None):
    return File(cartella, nome or percorso.rsplit("/", 1)[-1], deposito, versione, percorso, byte, sha256)


_Z = ("Comfy-Org/z_image_turbo", "6fc90a3b1b653e935a0d175e260736de25b84df5")
_W21 = ("Comfy-Org/Wan-2.1", "ddc3310a3aea914622253a6ef0f14b114ef62f3d")
_W22 = ("Comfy-Org/Wan-2.2", "5df3a4a3ed0628002308022198249dbbbd045d09")
_KIJAI = ("Kijai/WanVideo_comfy", "8260d429d19fd7a72304cad059160b95d843913f")
_LTX = ("Kijai/LTX2.3_comfy", "6d980fde0d330f2fed6ff8dfdfddb06d88a004e5")
_SA3 = ("Comfy-Org/stable-audio-3", "75aad8836271cb5a5123fb58304fae5d3bb4b0f9")
_RELAY = ("Comfy-Org/RelayVSR", "202c35eb0a5bb64b7017d5a09ea9acea87b7a081")

FILE = {
    # immagini
    "zimage": _f("diffusion_models", *_Z, "split_files/diffusion_models/z_image_turbo_int8_convrot.safetensors",
                 6201001296, "be517ebd47c912a5626a588e1aeea43e6be4a43c0cdcd2b48a2a780d9f358635"),
    "qwen": _f("text_encoders", *_Z, "split_files/text_encoders/qwen_3_4b_fp8_mixed.safetensors",
               5631994051, "72450b19758172c5a7273cf7de729d1c17e7f434a104a00167624cba94f68f15"),
    "zvae": _f("vae", *_Z, "split_files/vae/ae.safetensors",
               335304388, "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38"),
    # video
    "wan5": _f("diffusion_models", "Kijai/WanVideo_comfy_fp8_scaled", "033a4e487f60220b3d6e469599a6aebc46e13cee",
               "TI2V/Wan2_2-TI2V-5B_fp8_e4m3fn_scaled_KJ.safetensors",
               5277255650, "a83f54a2450d5471e5721e59ab556afa2d8793e30280713e3796b254c5286b48"),
    "turbo": _f("loras", *_KIJAI, "LoRAs/Wan22-Turbo/Wan22_TI2V_5B_Turbo_lora_rank_64_fp16.safetensors",
                332348584, "0ace5244e3d1256f884662c261b017249796cf5b95f05d5ed93cc02a478967b8"),
    "umt5": _f("text_encoders", *_W21, "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
               6735906897, "c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68"),
    "wvae22": _f("vae", *_W22, "split_files/vae/wan2.2_vae.safetensors",
                 1409400960, "e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156"),
    # modifica delle foto
    "klein": _f("diffusion_models", "black-forest-labs/FLUX.2-klein-4b-fp8",
                "5b4408e59397a4a37ccb46afe426d8ed86379441", "flux-2-klein-4b-fp8.safetensors",
                4070624520, "97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6"),
    "kvae": _f("vae", "Comfy-Org/flux2-klein", "5b3abca5c0dc1ecd4eaf3340868d09063fc1c965",
               "split_files/vae/flux2-vae.safetensors",
               336211292, "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3"),
    # 4K
    "relay": _f("diffusion_models", *_RELAY, "diffusion_models/relayvsr_x4_int8_convrot.safetensors",
                5164179952, "21303b3c5f9ab4e1fd3fe00df5dd2e0b343f0cf2e3d269e03a9872000a313a2e"),
    "rvae": _f("vae", *_RELAY, "vae/relayvsr_flash_vae_x4_fp32.safetensors",
               127759784, "7b8b8c99275fd5c4501b0589cc7b4c4506456a5df83160ef4e207e147b30f714"),
    # suoni e musica
    "sfx": _f("checkpoints", *_SA3, "checkpoints/stable_audio_3_small_sfx.safetensors",
              2270384940, "ed9cf1b6172f1a8c2921a9560c21109ff3239524563ced9dce6dcdef41e2f515"),
    "musica": _f("checkpoints", *_SA3, "checkpoints/stable_audio_3_small_music.safetensors",
                 2270384940, "da85866b11b01d0694d990785f6abbd79c8064df1b0e6f8aea52935e0ef84b64"),
    "t5g": _f("text_encoders", *_SA3, "text_encoders/t5gemma_b_b_ul2.safetensors",
              1187264003, "1e1eba25be8872edb0d3c6335c6658fd6388e7b14b60da6e454e404cfcd8150e"),
    # motore grande
    "wan22h": _f("diffusion_models", *_W22,
                 "split_files/diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors",
                 14294742832, "6122e79d55e0f235698d11d657f3b196c5273c830da00b2b013c5a048d5e6a42"),
    "wan22l": _f("diffusion_models", *_W22,
                 "split_files/diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors",
                 14294742832, "5471a457b6ac404202a5fbe6c11595a3d5641fc766b00f38763f72303fffc21e"),
    "luceh": _f("loras", *_W22, "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors",
                1226977424, "d176c808d6fc461999b68e321efcb7501b20b8c3797523ed0df14f7d1deff11e"),
    "lucel": _f("loras", *_W22, "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors",
                1226977424, "024f21de095bc8fad9809ded3e9e49a2e170dcf27075da8145ba7d60d8aab7f9"),
    "wvae": _f("vae", *_W21, "split_files/vae/wan_2.1_vae.safetensors",
               253815318, "2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b"),
    "rife": _f("frame_interpolation", "Comfy-Org/frame_interpolation", "aa7009be4d1471ea0bac91d6fe4d7e4b637cbbfc",
               "frame_interpolation/rife_v4.26.safetensors",
               22674688, "151874592c877740e5db11522f4514df569eeafb0a0fcb2696f16e9e8d317c94"),
    # video con audio
    "ltx": _f("diffusion_models", *_LTX,
              "diffusion_models/ltx-2.3-22b-distilled-1.1_transformer_only_int8_convrot.safetensors",
              21505993424, "30fe2173fdb18881eb2482ece17ca044bedb8f28a38550ea7230da796fb8b614"),
    "gemma": _f("text_encoders", "Comfy-Org/ltx-2", "ccde4ba417d7900669fd56dd292a883cee11ff37",
                "split_files/text_encoders/gemma_3_12B_it_fp4_mixed.safetensors",
                9447702218, "aaca463d11e6d8d2a4bdb0d6299214c15ef78a3f73e0ef8113d5a9d0219b3f6d"),
    "ltxt": _f("text_encoders", *_LTX, "text_encoders/ltx-2.3_text_projection_bf16.safetensors",
               2312149072, "911d59bb4cb7708179c9a0045ea0fe41212ecfb77aed3a02702b7c0a8274911f"),
    "ltxv": _f("vae", *_LTX, "vae/LTX23_video_vae_bf16.safetensors",
               1452258578, "01ea62d09bc139f95c5dee7b5c062ad6a3e6cd8be910a1983ac02e7eb5b8ee3b"),
    "ltxa": _f("vae", *_LTX, "vae/LTX23_audio_vae_bf16.safetensors",
               364855188, "5bc10fa4adecf99dda132d916e23048cbd56797702c5fa50eb5d2079048a38c3"),
    "ltxu": _f("latent_upscale_models", "Lightricks/LTX-2.3", "c1521179de480464f366a98a9d9b2acc4cc097b9",
               "ltx-2.3-spatial-upscaler-x2-1.1.safetensors",
               995743560, "5f416311fa8172b65af67530758964708d29a317b830d689a51143b7f91913ed"),
}

_ARTE = "artificialguybr/{}-Redmond-WAN2-I2V-14B"
EFFETTI_EXTRA = {
    # effetto (o camera) dell'app: (parola che lo attiva, deposito, versione, prefisso, seguito, byte, sha alto, basso)
    "esplosione": ("EXPLOSION", _ARTE.format("Explosion"), "145ca6ad0d7ab8370225b0de4650601128437a5c",
                   "[WAN2.2-I2V]EXPLOSION_REDMOND", 76775008,
                   "51b20f2b4f713d1021c1da78c5bdcebc273efa9a2c7c18992d93e3cebabba604",
                   "9630953d9830ea072f7698e6fc13d943f7f8da7f2d75edf5266a784255152774"),
    "polvere": ("Disintegration", _ARTE.format("Disintegration"), "a68546e6cbba0260db15db78f117f5085f2be5c2",
                "[Wan2.2]Disintegration_Redmond", 76775024,
                "555d2d39913a829820d844a9c9082fbaeaa8ca4d963087ad0cbf67f09d0fa606",
                "c71b0aabae6c73fee423f35f5ed088e082196ca41cddb9265424af5c6a3608a8"),
    "svanisce": ("Disappearing", _ARTE.format("Disappearing"), "0d01d44a17a45a2ef88441869f62dcc83226cbd1",
                 "[Wan2.2]Disappearing_Redmond", 153453616,
                 "3b3277144099e161ad4ec409363141d5507fb5bded919e49790f3b9a0c9e55ce",
                 "92ac4a839e7fdc6ec73e1bba7481adc75c10091202d0425aef42166ebd3b6ab2"),
    "fuoco": ("Spontaneous Combustion", _ARTE.format("Spontaneous-Combustion"),
              "a2e2cef72e8a6d8d08850eef99496b64dad7fdca", "[WAN2.2]Spontaneous_Combustion_Redmond", 76775056,
              "ce3608af487c769d66b9efb654c5645c72dbdfeb3809472b9bc0cacaa0e53193",
              "d74c4061ff0d736d17df987c1120a8017499c9ec4cfb2c95d83cd1cf6a97b459"),
    "fulmini": ("Thunder Hero", _ARTE.format("ThunderHero"), "27ea8397e55918269810f951b8947a4b024b72d1",
                "[WAN2.2]ThunderHero_Redmond", 153453640,
                "8a7066ecdec71e3639596fd7adbffdfe1d19519c564601b730f834658b7ce458",
                "f7c6b47ae93f1f4c2722345c47d9cafa3a69ff3ca442982ecdd0a767e6843b45"),
    "vetrina": ("360 Rotation", _ARTE.format("360Rotation"), "f89d5e868c483364279cd62e282c33eb8c6b6a1b",
                "[WAN2.2]360Rotation_Redmond", 153453616,
                "1dc6acbb1fd3b64646739ee559039c4bc8a8bb1b3ce5e94a29577846871686a4",
                "258af1a39cad4a4f4d2e027d752ce07b03623e1a07849b5b0994ff17c169530b"),
    "gonfia": ("INFL8", "systms/SYSTMS-INFL8-LoRA-Wan22", "2d48a72ce9e34eff34f175e96630b04e41035519",
               "SYSTMS_INFL8_LORA_WAN22", 306807976,
               "570d1f47738581e65ac2f66bfc60d83c21c0ebe03aff5849b62e7d7f49a4fb21",
               "8d021dbda08bbbb5d8a7028b20075a2509ef7a55b4c995a1cf4677fe0a7142ef"),
    "giro": ("orbit 360 around the subject", "ostris/wan22_i2v_14b_orbit_shot_lora",
             "7b637fe0079bbf4ac0f977ff2c58971b8835b9c7", "wan22_14b_i2v_orbit", 153453568,
             "29577153141ca7f6405e34259d52bd32c673be7fd647dd607ba57db11c73cf14",
             "6eed20e70161f97d209fca83fd5f1a37119885590a25db1ce3231b122c6ecf95"),
}
for _id, (_, _dep, _ver, _pre, _byte, _alto, _basso) in EFFETTI_EXTRA.items():
    for _chi, _sha in (("high", _alto), ("low", _basso)):
        FILE[f"fx_{_id}_{_chi}"] = _f("loras", _dep, _ver, f"{_pre}_{_chi}_noise.safetensors", _byte, _sha,
                                      nome=f"studio_{_id}_{_chi}.safetensors")

# «ram» e' in GB effettivi: un portatile da 16 ne mostra spesso 14 o 15, perche' una parte va alla scheda video.
PACCHETTI = [
    {"id": "immagini", "nome": "Immagini", "serve": True, "file": ["zimage", "qwen", "zvae"],
     "info": "Crea immagini da un'idea e scrive i testi per i video."},
    {"id": "video", "nome": "Video", "serve": True, "file": ["wan5", "turbo", "umt5", "wvae22"],
     "info": "Dà vita alle immagini e alle tue foto. Solo per uso personale, non per lavoro: lo chiede la licenza."},
    {"id": "ritocco", "nome": "Modifica foto", "consigliato": True, "file": ["klein", "kvae"],
     "info": "Cambia una foto con le parole e tiene lo stesso personaggio nelle storie."},
    {"id": "quattrok", "nome": "4K con dettagli nuovi", "consigliato": True, "ram": 13.5, "file": ["relay", "rvae"],
     "info": "Senza questo il 4K si fa lo stesso, ma con meno dettaglio."},
    {"id": "suoni", "nome": "Suoni e musica", "file": ["sfx", "t5g", "musica"],
     "info": "Aggiunge rumori d'ambiente o una musica ai video."},
    {"id": "massima", "nome": "Motore grande", "ram": 13.5, "ssd": True,
     "file": ["wan22h", "wan22l", "luceh", "lucel", "umt5", "wvae", "rife"],
     "info": "Capisce meglio i movimenti difficili e può partire da una foto e arrivare a un'altra. È molto più lento e "
             "crea video meno definiti: li ingrandisce il 4K."},
    {"id": "effetti", "nome": "Effetti speciali", "ram": 13.5, "ssd": True, "vuole": "massima",
     "file": [f"fx_{e}_{c}" for e in EFFETTI_EXTRA for c in ("high", "low")],
     "info": "Esplosioni, fuoco, polvere, fulmini… riescono molto meglio. Funziona con il «Motore grande»."},
    {"id": "sonoro", "nome": "Video già con l'audio", "ram": 28, "ssd": True,
     "file": ["ltx", "gemma", "ltxt", "ltxv", "ltxa", "ltxu"],
     "info": "Crea immagini e rumori insieme. È sperimentale e vuole un PC con 32 GB di memoria."},
]
PER_ID = {p["id"]: p for p in PACCHETTI}


def indirizzi(f):
    """Prima la versione esatta che abbiamo provato, poi quella corrente."""
    base = f"https://huggingface.co/{f.deposito}/resolve/"
    return [f"{base}{v}/{quote(f.percorso)}" for v in (f.versione, "main")]


def percorso(f):
    return comune.MODELLI / f.cartella / f.nome


def _byte(p):
    try:
        return p.stat().st_size
    except OSError:
        return 0


def presente(f):
    return _byte(percorso(f)) == f.byte


def installato(id_):
    return all(presente(FILE[n]) for n in PER_ID[id_]["file"])


def mancanti(ids):
    """I file ancora da scaricare per questi pacchetti, senza doppioni e nell'ordine giusto."""
    nomi = dict.fromkeys(n for p in PACCHETTI if p["id"] in ids for n in p["file"])
    return [FILE[n] for n in nomi if not presente(FILE[n])]


def da_scaricare(file):
    """Quanti byte mancano di questi file, contando i pezzi gia' presi."""
    return sum(f.byte - _byte(percorso(f).with_name(f.nome + ".parziale")) for f in file if not presente(f))


def solo_suoi(id_):
    """I file che si possono togliere senza rompere gli altri pacchetti (i primi due servono anche se stanno arrivando)."""
    altri = {n for p in PACCHETTI if p["id"] != id_ and (p.get("serve") or installato(p["id"])) for n in p["file"]}
    return [FILE[n] for n in PER_ID[id_]["file"] if n not in altri]


def adatto(pacchetto, pc):
    """None se il computer va bene, altrimenti il motivo da mostrare."""
    if pacchetto.get("ram") and pc.get("ram") and pc["ram"] < pacchetto["ram"]:
        return f"Vuole un PC con {'32' if pacchetto['ram'] > 20 else '16'} GB di memoria: il tuo ne ha {pc['ram']:.0f}."
    if pacchetto.get("ssd") and pc.get("ssd") is False:
        return "Vuole un disco SSD: su questo disco sarebbe troppo lento."
    return None
