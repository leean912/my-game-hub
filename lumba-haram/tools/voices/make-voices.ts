// Generates every spoken line in the game with Kokoro TTS (kokoro-js, runs
// locally, no API key), once, ahead of time:
//
//   cd tools/voices && npm install && node make-voices.ts
//
// Reads all the lines from src/game/lines.ts and writes, per voice, one MP3 with
// every line in it plus an index (public/voices/voices.json) of where each line
// starts. The game plays the right stretch of the right voice when someone talks.
// Clips are cached in .cache/, so after editing a few lines only those are redone.
//
// Kokoro has no Malay voice, so the lines are turned into phonemes here:
// English words with Kokoro's own English pronunciation (espeak-ng), Malay
// words with the rules below (Malay spelling is very regular), and then spoken
// by an English voice. Peninsular touches: a word-final -a is said "-ə"
// (saya -> sayə), a final -r is dropped (sabar -> saba), stress on the
// second-last syllable. (Two things that would be more correct but don't
// survive an English voice: Malay's tapped r comes out as a "d" and a final -k
// as a glottal stop comes out as a "t", so r is an English r and -k a k. Checked
// by transcribing the results with Whisper.)
//
// Other commands:
//   node make-voices.ts --dry                     print every line's phonemes, generate nothing
//   node make-voices.ts --say "Kereta saya on the way!" [--voice af_heart]
//                                                 just that, to preview.wav (to try out a pronunciation)
//
// A word said wrong? Add it to EN (if it's English) or to SAY (its phonemes).

import { KokoroTTS } from 'kokoro-js';
import { phonemize } from 'phonemizer';
import { Mp3Encoder } from '@breezystack/lamejs';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as LINES from '../../src/game/lines.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '../../public/voices');
const CACHE = join(HERE, '.cache');

/**
 * The voices. Passers-by and other drivers get one of the two women's or two
 * men's voices (the game picks per person); PLAYER_* lines are yours.
 */
const VOICES: Record<string, { kokoro: string; player: boolean }> = {
  f1: { kokoro: 'af_heart', player: false },
  f2: { kokoro: 'af_bella', player: false },
  m1: { kokoro: 'am_michael', player: false },
  m2: { kokoro: 'am_fenrir', player: false },
  p: { kokoro: 'am_puck', player: true },
};

/** Bump this when the pronunciation rules change, so cached clips are redone. */
const G2P_VERSION = 2;

/** English words in the lines (everything else is read as Malay). */
const EN = new Set(`
  already block boss bro car careful cars chop coming double eyes finally fine first flash for go going green hello
  hmph i in insurance is leg light many middle move my not ok okay on one oops ops or park parking pass relax reverse
  rush shortcut slow so sorry spot thank thanks the tow truck uncle walking way what whoa wrong you
  bye door gear highway lane signal line ready
`.trim().split(/\s+/));

/** English words better said as another word. */
const EN_AS: Record<string, string> = { ok: 'okay', ops: 'oops', hmph: 'hmm' };

/**
 * Malay words the rules can't get right, as phonemes (ˈ before the stressed
 * vowel). Mostly the "e" in the spelling that's said "e" (taling) rather than
 * "ə" (pepet): the spelling doesn't show which.
 */
const SAY: Record<string, string> = {
  kereta: 'kəɹˈetə', esok: 'ˈesok', boleh: 'bˈoleh', tengok: 'tˈeŋok', kedekut: 'kədˈekut', lesen: 'lˈesən',
  bateri: 'batˈeɹi', brek: 'bɹˈek', rezeki: 'ɹəzˈeki', eh: 'ˈeh', hehe: 'hˈehe', paiseh: 'pˈaɪseh', maaf: 'mˈaʔaf',
  aiyo: 'aɪjˈo', aiyoyo: 'aɪjojˈo', aiya: 'aɪjˈa', ish: 'ˈiʃ', oi: 'ˈɔɪ', hoi: 'hˈɔɪ', woi: 'wˈɔɪ', ha: 'hˈa',
  kl: 'kˌeɪˈɛl', geng: 'ɡˈeŋ', rempit: 'ɹəmpˈit', bos: 'bˈos', hiyaaa: 'hijˈaː', cis: 'ʧˈis', teh: 'tˈeh',
};

/** Little words that don't take the stress. */
const UNSTRESSED = new Set(['la', 'lah', 'je', 'ke', 'ni', 'tu', 'pun', 'ka', 'ah', 'ya', 'dah', 'kan', 'yang', 'di']);

const isVowel = (c: string | undefined) => !!c && 'aeiou'.includes(c);

/** One Malay word to phonemes. */
export function malay(word: string): string {
  const w = word.toLowerCase();
  if (SAY[w]) return SAY[w];
  type Ph = { p: string; v: boolean };
  const out: Ph[] = [];
  let i = 0;
  while (i < w.length) {
    const c = w[i], two = w.slice(i, i + 2), atEnd = i + 2 === w.length;
    if (two === 'ng') { out.push({ p: 'ŋ', v: false }); i += 2; continue; }
    if (two === 'ny' && isVowel(w[i + 2])) { out.push({ p: 'ɲ', v: false }); i += 2; continue; }
    if (two === 'sy' || two === 'sh') { out.push({ p: 'ʃ', v: false }); i += 2; continue; }
    if (two === 'kh') { out.push({ p: 'k', v: false }); i += 2; continue; }
    if (two === 'gh') { out.push({ p: 'ɣ', v: false }); i += 2; continue; }
    if (atEnd && two === 'ai') { out.push({ p: 'aɪ', v: true }); i += 2; continue; }
    if (atEnd && two === 'au') { out.push({ p: 'aʊ', v: true }); i += 2; continue; }
    if (atEnd && two === 'oi') { out.push({ p: 'ɔɪ', v: true }); i += 2; continue; }
    const last = i === w.length - 1;
    switch (c) {
      case 'a': out.push({ p: 'a', v: true }); break;
      case 'e': out.push({ p: 'ə', v: true }); break;
      case 'i': out.push({ p: 'i', v: true }); break;
      case 'o': out.push({ p: 'o', v: true }); break;
      case 'u': out.push({ p: 'u', v: true }); break;
      case 'c': out.push({ p: 'ʧ', v: false }); break;
      case 'j': out.push({ p: 'ʤ', v: false }); break;
      case 'y': out.push({ p: 'j', v: false }); break;
      case 'g': out.push({ p: 'ɡ', v: false }); break;
      case 'q': out.push({ p: 'k', v: false }); break;
      case 'x': out.push({ p: 'ks', v: false }); break;
      case 'r': if (!last) out.push({ p: 'ɹ', v: false }); break; // final r dropped, as in KL
      case 'k': out.push({ p: 'k', v: false }); break;
      default: if (/[a-z]/.test(c)) out.push({ p: c, v: false });
    }
    i++;
  }
  const nuclei = out.map((x, k) => (x.v ? k : -1)).filter((k) => k >= 0);
  // Stress: the second-last syllable, unless its vowel is a schwa (then the last).
  let stressed = -1;
  if (nuclei.length && !UNSTRESSED.has(w)) {
    stressed = nuclei.length >= 2 ? nuclei[nuclei.length - 2] : nuclei[0];
    if (nuclei.length >= 2 && out[stressed].p === 'ə') stressed = nuclei[nuclei.length - 1];
  }
  // Word-final -a said as a schwa (saya -> sayə), in words of two syllables or
  // more, unless it carries the stress (kena, kerja).
  const end = out.length - 1;
  if (nuclei.length >= 2 && w.endsWith('a') && out[end].p === 'a' && stressed !== end) out[end].p = 'ə';
  if (stressed >= 0) out[stressed].p = 'ˈ' + out[stressed].p;
  return out.map((x) => x.p).join('');
}

/** English words to phonemes, the way kokoro-js does it itself. */
async function english(words: string): Promise<string> {
  const ph = (await phonemize(words, 'en-us')).join(' ');
  return ph.replace(/ʲ/g, 'j').replace(/r/g, 'ɹ').replace(/x/g, 'k').replace(/ɬ/g, 'l').trim();
}

/** A whole line to phonemes: runs of English and Malay words, punctuation kept for the intonation. */
export async function toPhonemes(line: string): Promise<string> {
  const tokens = line.replace(/-/g, ' ').match(/[A-Za-z']+|[.,!?…;:]+/g) ?? [];
  let out = '';
  let run: string[] = [];
  let runEn = false;
  const flush = async () => {
    if (!run.length) return;
    const ph = runEn ? await english(run.join(' ')) : run.map(malay).join(' ');
    out += (out && !/[ ]$/.test(out) ? ' ' : '') + ph;
    run = [];
  };
  for (const t of tokens) {
    if (/^[.,!?…;:]+$/.test(t)) {
      await flush();
      out += t + ' ';
      continue;
    }
    const lw = t.toLowerCase();
    const en = EN.has(lw);
    if (run.length && en !== runEn) await flush();
    runEn = en;
    run.push(en ? EN_AS[lw] ?? (t === t.toUpperCase() && t.length > 1 ? lw : t) : lw);
  }
  await flush();
  return out.trim();
}

// ---------------------------------------------------------------- lines

/** Every line, and who says it: you (PLAYER_* lines) and/or everyone else. */
function allLines(): { text: string; player: boolean; others: boolean }[] {
  const seen = new Map<string, { player: boolean; others: boolean }>();
  const walk = (v: unknown, player: boolean) => {
    if (typeof v === 'string') {
      const w = seen.get(v) ?? { player: false, others: false };
      if (player) w.player = true; else w.others = true;
      seen.set(v, w);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, player));
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, player));
  };
  for (const [name, v] of Object.entries(LINES)) walk(v, name.startsWith('PLAYER_'));
  return [...seen].map(([text, w]) => ({ text, ...w }));
}

// ---------------------------------------------------------------- audio

const RATE = 24000;

/** Cut the silence at both ends (keeping a little), and even out the loudness. */
function tidy(a: Float32Array): Float32Array {
  const th = 0.008;
  let s = 0, e = a.length - 1;
  while (s < e && Math.abs(a[s]) < th) s++;
  while (e > s && Math.abs(a[e]) < th) e--;
  s = Math.max(0, s - Math.round(0.03 * RATE));
  e = Math.min(a.length - 1, e + Math.round(0.06 * RATE));
  const out = a.slice(s, e + 1);
  let sum = 0, peak = 0;
  for (const x of out) { sum += x * x; peak = Math.max(peak, Math.abs(x)); }
  const rms = Math.sqrt(sum / (out.length || 1));
  const g = Math.min(0.12 / (rms || 1), 0.95 / (peak || 1));
  for (let i = 0; i < out.length; i++) out[i] *= g;
  return out;
}

function encodeMp3(pcm: Float32Array): Buffer {
  const enc = new Mp3Encoder(1, RATE, 40);
  const block = 1152;
  const chunks: Uint8Array[] = [];
  const s16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) s16[i] = Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767)));
  for (let i = 0; i < s16.length; i += block) {
    const b = enc.encodeBuffer(s16.subarray(i, i + block));
    if (b.length) chunks.push(new Uint8Array(b));
  }
  const end = enc.flush();
  if (end.length) chunks.push(new Uint8Array(end));
  return Buffer.concat(chunks);
}

function writeWav(path: string, pcm: Float32Array) {
  const n = pcm.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + i * 2);
  writeFileSync(path, buf);
}

// ---------------------------------------------------------------- main

const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };

if (args.includes('--dry')) {
  for (const { text } of allLines()) console.log(text.padEnd(42), await toPhonemes(text));
  process.exit(0);
}

console.log('loading Kokoro (the first run downloads the model, ~90 MB)…');
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });

async function speak(text: string, voice: string): Promise<Float32Array> {
  const ph = await toPhonemes(text);
  const { input_ids } = tts.tokenizer(ph, { truncation: true });
  const audio = await tts.generate_from_ids(input_ids, { voice: voice as 'af_heart' });
  return tidy(audio.audio as Float32Array);
}

const say = arg('--say');
if (say) {
  const voice = arg('--voice') ?? 'af_heart';
  console.log(await toPhonemes(say));
  writeWav(join(HERE, 'preview.wav'), await speak(say, voice));
  console.log('wrote', join(HERE, 'preview.wav'));
} else {
  await makeAll();
}
// Let the speech engine shut down its threads before Node exits (exiting under it crashes).
await (tts.model as unknown as { dispose(): Promise<void> }).dispose();

async function makeAll() {
const lines = allLines();
mkdirSync(OUT, { recursive: true });
const GAP = Math.round(0.3 * RATE);
const index: { rate: number; voices: Record<string, { file: string; clips: Record<string, [number, number]> }> } = { rate: RATE, voices: {} };
let made = 0, cached = 0;
const t0 = performance.now();
for (const [id, v] of Object.entries(VOICES)) {
  const mine = lines.filter((l) => (v.player ? l.player : l.others));
  const parts: Float32Array[] = [new Float32Array(GAP)];
  const clips: Record<string, [number, number]> = {};
  let at = GAP;
  for (const { text } of mine) {
    const key = createHash('sha1').update(`${G2P_VERSION}|${v.kokoro}|${text}`).digest('hex').slice(0, 16);
    const file = join(CACHE, `${key}.f32`);
    let pcm: Float32Array;
    if (existsSync(file)) {
      const b = readFileSync(file);
      pcm = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
      cached++;
    } else {
      pcm = await speak(text, v.kokoro);
      mkdirSync(CACHE, { recursive: true });
      writeFileSync(file, Buffer.from(pcm.buffer));
      made++;
      if (made % 20 === 0) console.log(`  ${made} generated (${((performance.now() - t0) / 1000).toFixed(0)} s)…`);
    }
    clips[text] = [+(at / RATE).toFixed(3), +(pcm.length / RATE).toFixed(3)];
    parts.push(pcm, new Float32Array(GAP));
    at += pcm.length + GAP;
  }
  const all = new Float32Array(at);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const mp3 = encodeMp3(all);
  writeFileSync(join(OUT, `${id}.mp3`), mp3);
  index.voices[id] = { file: `${id}.mp3`, clips };
  console.log(`${id} (${v.kokoro}): ${mine.length} lines, ${(at / RATE).toFixed(0)} s, ${(mp3.length / 1024).toFixed(0)} KB`);
}
writeFileSync(join(OUT, 'voices.json'), JSON.stringify(index));
console.log(`done: ${made} generated, ${cached} from the cache, in ${((performance.now() - t0) / 1000).toFixed(0)} s -> public/voices/`);
}
