"""Percorsi ed elenco dei modelli, condivisi da installazione e programma."""
import os
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
STRUMENTI = BASE / "strumenti"
MOTORE = BASE / "motore"
COMFY = MOTORE / "ComfyUI"
MODELLI = COMFY / "models"
INGRANDITORE = MOTORE / "realesrgan"
CREAZIONI = BASE / "creazioni"
WINDOWS = os.name == "nt"
ESRGAN = INGRANDITORE / ("realesrgan-ncnn-vulkan.exe" if WINDOWS else "realesrgan-ncnn-vulkan")

COMFY_VERSIONE = "v0.50.0"

_WAN = "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/"
_ZIMG = "https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/"

# (cartella, indirizzo)
FILE_MODELLI = [
    ("diffusion_models", _WAN + "diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors"),
    ("diffusion_models", _WAN + "diffusion_models/wan2.1_fun_inp_1.3B_bf16.safetensors"),
    ("text_encoders", _WAN + "text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors"),
    ("vae", _WAN + "vae/wan_2.1_vae.safetensors"),
    ("clip_vision", _WAN + "clip_vision/clip_vision_h.safetensors"),
    ("diffusion_models", _ZIMG + "diffusion_models/z_image_turbo_int8_convrot.safetensors"),
    ("text_encoders", _ZIMG + "text_encoders/qwen_3_4b_fp8_mixed.safetensors"),
    ("vae", _ZIMG + "vae/ae.safetensors"),
]


def modelli_mancanti():
    return [u.rsplit("/", 1)[1] for c, u in FILE_MODELLI if not (MODELLI / c / u.rsplit("/", 1)[1]).exists()]
