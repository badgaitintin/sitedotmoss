import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  Talk2MeTokenizer,
  parseSentencePieceModel,
  type Talk2MeConfig,
} from '../src/lib/talktome/tokenizer';
import { DAILY_SMALL_TALK_PROMPTS, pickRandomPrompts } from '../src/lib/talktome/prompts';

const bpePath = resolve(
  process.cwd(),
  'public/Talk2Me/talktome-rosalia/talk2me_rosalia_bpe.model'
);
const bpeBuf = readFileSync(bpePath);
const pieces = parseSentencePieceModel(
  bpeBuf.buffer.slice(bpeBuf.byteOffset, bpeBuf.byteOffset + bpeBuf.byteLength)
);

const cfg: Talk2MeConfig = {
  ctx_len: 1024,
  tgt_len: 48,
  d_model: 256,
  k_semantic: 32,
  m_entity: 32,
  vocab_size: pieces.length,
  pad_id: 0,
  bos_id: 2,
  eou_id: 4,
  special_block_ids: [0, 1, 2, 3, 5, 6],
  pieces,
};

const tokenizer = new Talk2MeTokenizer(cfg);

describe('Talk2MeTokenizer (Rosalia BPE)', () => {
  it('loads 12,000 SentencePiece pieces from talk2me_rosalia_bpe.model', () => {
    expect(pieces.length).toBe(12000);
  });

  it('round-trips standard English conversational text with BPE merges', () => {
    const sample = "Hello! How are you doing today? I'm doing pretty well.";
    const ids = tokenizer.encode(sample);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThan(sample.length);
    expect(tokenizer.decode(ids)).toBe(sample);
  });

  it('handles UTF-8 byte fallback for non-vocab characters cleanly', () => {
    const sample = 'Hello สวัสดี';
    const ids = tokenizer.encode(sample);
    expect(ids.some((id) => id >= 7 && id <= 262)).toBe(true);
    expect(tokenizer.decode(ids)).toBe(sample);
  });

  it('terminates dialogue turns with eou_id and left-pads to ctx_len=1024', () => {
    const ctx = tokenizer.encodeDialogueContext([
      { role: 'user', text: 'Hi there' },
      { role: 'assistant', text: 'Hello!' },
      { role: 'user', text: 'How are you?' },
    ]);
    expect(ctx.length).toBe(1024);
    expect(Number(ctx[1023])).toBe(cfg.eou_id);
    expect(Number(ctx[0])).toBe(cfg.pad_id);
    const eouCount = Array.from(ctx).filter((id) => Number(id) === cfg.eou_id).length;
    expect(eouCount).toBe(3);
  });

  it('keeps the trailing ctx_len tokens when dialogue exceeds max context length', () => {
    const longTurns = Array.from({ length: 120 }, (_, idx) => ({
      role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `Turn number ${idx} talking about computer science and artificial intelligence.`,
    }));
    const ctx = tokenizer.encodeDialogueContext(longTurns);
    expect(ctx.length).toBe(1024);
    expect(Number(ctx[ctx.length - 1])).toBe(cfg.eou_id);
    expect(Number(ctx[0])).not.toBe(cfg.pad_id);
  });
});

describe('DAILY_SMALL_TALK_PROMPTS & pickRandomPrompts', () => {
  it('picks unique prompts without modifying source list', () => {
    expect(DAILY_SMALL_TALK_PROMPTS.length).toBeGreaterThanOrEqual(40);
    const picked = pickRandomPrompts(4, () => 0.25);
    expect(picked.length).toBe(4);
    expect(new Set(picked).size).toBe(4);
    for (const p of picked) {
      expect(DAILY_SMALL_TALK_PROMPTS).toContain(p);
    }
  });
});
