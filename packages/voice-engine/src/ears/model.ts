import { EAR_FILES } from './engine.ts';

/** Parakeet TDT 0.6B v3, by NVIDIA, made smaller by the authors of sherpa-onnx. */
export const EAR_SOURCE = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2',
  size: 488_140_948,
  sha256: '45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d',
} as const;

/** To be changed with the files: those of before are thrown away. */
export const EAR_MODEL_ID = 'parakeet-tdt-0.6b-v3-int8-2026-12-25';
export const EAR_MODEL_FILES: readonly string[] = Object.values(EAR_FILES);

/** The licence of the model asks to say who made it. */
export const EAR_NOTICE_TEXT = `Parakeet TDT 0.6B v3, by NVIDIA: https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3
It is under the licence Creative Commons Attribution 4.0:
https://creativecommons.org/licenses/by/4.0/

The authors of sherpa-onnx have made it smaller (Apache License 2.0): https://github.com/k2-fsa/sherpa-onnx
JARVIS has changed nothing. NVIDIA does not endorse it.
`;
