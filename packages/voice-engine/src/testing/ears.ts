import { EAR_FILES, type Speech } from '../ears/engine.ts';
import { BANDS, bandOf, RATE } from '../ears/features.ts';
import { bytesOf, FLOAT, INT32, INT64 } from '../prepare/onnx-file.ts';
import { model, place } from './onnx.ts';

/**
 * Ears of a few kilobytes that know four words, each of them a chord: for the tests, which then run
 * the same models, the same way, without the six hundred megabytes of the real ones.
 */
const WORDS = ['ciao', 'jarvis', 'stop', 'domani'] as const;
export type Word = (typeof WORDS)[number];
const NOTES = 6;
/** Far enough from each other that none is heard as its neighbour. */
const chord = (word: Word) =>
  Array.from({ length: NOTES }, (_, note) => 1_200 * 1.07 ** (4 * note + WORDS.indexOf(word)));

/** After the end of a word, so many moments are jumped over. */
const JUMP = 4;
interface Piece {
  text: string;
  of: Word;
  /** The loudest is written first. */
  loud: number;
  jump: number;
}
const PIECES: readonly Piece[] = [
  { text: '▁ciao', of: 'ciao', loud: 1, jump: JUMP },
  { text: '▁jarvis', of: 'jarvis', loud: 1, jump: JUMP },
  // In a language that JARVIS does not speak.
  { text: '▁стоп', of: 'stop', loud: 1.2, jump: JUMP },
  { text: '▁stop', of: 'stop', loud: 1, jump: JUMP },
  { text: '▁doma', of: 'domani', loud: 1.2, jump: 0 },
  { text: 'ni', of: 'domani', loud: 1, jump: JUMP },
];
const WIDTH = PIECES.length;
/** So many moments of the sound become one, which looks also at those around. */
const TOGETHER = 8;
const LOOKS = 3 * TOGETHER;
const MEMORY = [2, 1, 640];

/**
 * How loud each chord is, compared with the rest of the recording and with the other notes of the same
 * moment: a noise has them all. Its numbers are in another file.
 */
function encoder(): [model: Uint8Array, weights: Uint8Array] {
  const chords = new Float32Array(WIDTH * BANDS * LOOKS);
  PIECES.forEach(({ of, loud }, index) => {
    const row = index * BANDS * LOOKS;
    chords.fill(-loud / (BANDS * LOOKS), row, row + BANDS * LOOKS);
    for (const note of chord(of)) {
      const start = row + bandOf(note) * LOOKS;
      chords.fill(loud / (NOTES * LOOKS), start, start + LOOKS);
    }
  });
  return [
    model(
      [place('audio_signal', FLOAT, [1, BANDS, 'time']), place('length', INT64, [1])],
      [
        {
          type: 'Conv',
          input: ['audio_signal', 'chords'],
          output: ['outputs'],
          attributes: {
            kernel_shape: [LOOKS],
            strides: [TOGETHER],
            pads: [TOGETHER, 2 * TOGETHER - 1],
          },
        },
        { type: 'Add', input: ['length', 'more'], output: ['longer'] },
        { type: 'Div', input: ['longer', 'together'], output: ['encoded_lengths'] },
      ],
      [
        ['chords', [WIDTH, BANDS, LOOKS], chords, EAR_FILES.weights],
        ['more', [], BigInt64Array.of(BigInt(TOGETHER - 1))],
        ['together', [], BigInt64Array.of(BigInt(TOGETHER))],
      ],
      place('outputs', FLOAT, [1, WIDTH, 'moments']),
      place('encoded_lengths', INT64, [1]),
    ),
    bytesOf(chords),
  ];
}

/** What cannot follow a piece: the same word again, up to there. The last row is the beginning. */
const decoder = () =>
  model(
    [
      place('targets', INT32, [1, 1]),
      place('target_length', INT32, [1]),
      place('states.1', FLOAT, MEMORY),
      place('onnx::Slice_3', FLOAT, MEMORY),
    ],
    [
      { type: 'Gather', input: ['said', 'targets'], output: ['found'] },
      { type: 'Transpose', input: ['found'], output: ['outputs'], attributes: { perm: [0, 2, 1] } },
      { type: 'Identity', input: ['states.1'], output: ['states'] },
      { type: 'Identity', input: ['onnx::Slice_3'], output: ['162'] },
      { type: 'Identity', input: ['target_length'], output: ['prednet_lengths'] },
    ],
    [
      [
        'said',
        [WIDTH + 1, WIDTH],
        Float32Array.from([
          ...PIECES.flatMap(({ of }, last) =>
            PIECES.map((piece, index) => (piece.of === of && index <= last ? 1 : 0)),
          ),
          ...PIECES.map(() => 0),
        ]),
      ],
    ],
    place('outputs', FLOAT, [1, WIDTH, 1]),
    place('prednet_lengths', INT32, [1]),
    place('states', FLOAT, MEMORY),
    place('162', FLOAT, MEMORY),
  );

/** The loudest piece that can follow, and how many moments to jump over with it. */
const joiner = () =>
  model(
    [
      place('encoder_outputs', FLOAT, [1, WIDTH, 1]),
      place('decoder_outputs', FLOAT, [1, WIDTH, 1]),
    ],
    [
      { type: 'Mul', input: ['decoder_outputs', 'much'], output: ['less'] },
      { type: 'Sub', input: ['encoder_outputs', 'less'], output: ['loud'] },
      { type: 'Concat', input: ['loud', 'nothing'], output: ['pieces'], attributes: { axis: 1 } },
      {
        type: 'ArgMax',
        input: ['pieces'],
        output: ['loudest'],
        attributes: { axis: 1, keepdims: 0 },
      },
      { type: 'Gather', input: ['jumps', 'loudest'], output: ['jump'] },
      { type: 'Transpose', input: ['jump'], output: ['jumping'], attributes: { perm: [0, 2, 1] } },
      {
        type: 'Concat',
        input: ['pieces', 'jumping'],
        output: ['outputs'],
        attributes: { axis: 1 },
      },
    ],
    [
      ['much', [], Float32Array.of(100)],
      ['nothing', [1, 1, 1], Float32Array.of(0.8)],
      [
        'jumps',
        [WIDTH + 1, JUMP + 1],
        Float32Array.from(
          [...PIECES.map(({ jump }) => jump), 1].flatMap((jump) =>
            Array.from({ length: JUMP + 1 }, (_, index) => (index === jump ? 1 : 0)),
          ),
        ),
      ],
    ],
    place('outputs', FLOAT, [1, WIDTH + 1 + JUMP + 1, 1]),
  );

/** Their files, with the names of the real ones. */
export function earFiles(): Map<string, Uint8Array> {
  const [encoderFile, weights] = encoder();
  const pieces = [...PIECES.map(({ text }) => text), '<blk>'];
  return new Map([
    [EAR_FILES.encoder, encoderFile],
    [EAR_FILES.weights, weights],
    [EAR_FILES.decoder, decoder()],
    [EAR_FILES.joiner, joiner()],
    [
      EAR_FILES.pieces,
      new TextEncoder().encode(pieces.map((piece, index) => `${piece} ${index}\n`).join('')),
    ],
  ]);
}

const WORD_SECONDS = 0.25;
const REST_SECONDS = 0.25;
/** A chord begins and ends softly, or its click would be heard on every note. */
const EDGE_SECONDS = 0.02;
/** The noise of a room, compared with one note. */
const NOISE = 0.17;

/** Somebody who says these words to them, never the same twice in a row. */
export function recordingOf(
  words: readonly Word[],
  { rate = RATE, loud = 0.3, before = 0.3, after = 0.3 } = {},
): Speech {
  const long = (seconds: number) => Math.round(seconds * rate);
  const each = WORD_SECONDS + REST_SECONDS;
  let seed = 7;
  const sound = Float32Array.from({ length: long(before + words.length * each + after) }, () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return (loud / NOTES) * NOISE * ((seed / 2_147_483_647) * 2 - 1);
  });
  words.forEach((word, index) => {
    const start = long(before + index * each);
    const length = long(WORD_SECONDS);
    for (let at = 0; at < length; at += 1) {
      const edge = Math.min(1, Math.min(at, length - at) / long(EDGE_SECONDS));
      const value = chord(word).reduce(
        (sum, hz, note) => sum + Math.sin((2 * Math.PI * hz * at) / rate + note),
        0,
      );
      sound[start + at] = (sound[start + at] as number) + (loud / NOTES) * edge * value;
    }
  });
  return { sound, rate, language: 'it' };
}
