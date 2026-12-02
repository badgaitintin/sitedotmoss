import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Talk2MeTokenizer, type Talk2MeConfig } from '../src/lib/talktome/tokenizer';
import { DAILY_SMALL_TALK_PROMPTS, pickRandomPrompts } from '../src/lib/talktome/prompts';

const cfgPath = resolve(process.cwd(), 'public/Talk2Me/web_tokenizer_config.json');
const cfg = JSON.parse(readFileSync(cfgPath, 'utf-8')) as Talk2MeConfig;
const tokenizer = new Talk2MeTokenizer(cfg);

describe('Talk2MeTokenizer', () => {
  it('round-trips standard English conversational text with BPE merges', () => {
    const sample = "Hello! How are you doing today? I'm doing pretty well.";
    const ids = tokenizer.encode(sample);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThan(sample.length); // BPE must actually compress words
    expect(tokenizer.decode(ids)).toBe(sample);
  });

  it('handles UTF-8 byte fallback for non-vocab characters cleanly', () => {
    const sample = 'Hello สวัสดี';
    const ids = tokenizer.encode(sample);
    // Thai characters should fall back to <0xNN> byte tokens (7..262)
    expect(ids.some((id) => id >= 7 && id <= 262)).toBe(true);
    expect(tokenizer.decode(ids)).toBe(sample);
  });

  it('terminates dialogue turns with eou_id and left-pads to ctx_len', () => {
    const ctx = tokenizer.encodeDialogueContext([
      { role: 'user', text: 'Hi there' },
      { role: 'assistant', text: 'Hello!' },
      { role: 'user', text: 'How are you?' },
    ]);
    expect(ctx.length).toBe(cfg.ctx_len);
    expect(Number(ctx[cfg.ctx_len - 1])).toBe(cfg.eou_id);
    expect(Number(ctx[0])).toBe(cfg.pad_id);
    const eouCount = Array.from(ctx).filter((id) => Number(id) === cfg.eou_id).length;
    expect(eouCount).toBe(3);
  });

  it('keeps the trailing ctx_len tokens when dialogue exceeds max context length', () => {
    const longTurns = Array.from({ length: 30 }, (_, idx) => ({
      role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `Turn number ${idx} talking about computer science and artificial intelligence.`,
    }));
    const ctx = tokenizer.encodeDialogueContext(longTurns);
    expect(ctx.length).toBe(cfg.ctx_len);
    expect(Number(ctx[ctx.length - 1])).toBe(cfg.eou_id);
    expect(Number(ctx[0])).not.toBe(cfg.pad_id);
  });
});

describe('DAILY_SMALL_TALK_PROMPTS & pickRandomPrompts', () => {
  it('picks unique prompts without modifying source list', () => {
    expect(DAILY_SMALL_TALK_PROMPTS.length).toBe(40);
    const picked = pickRandomPrompts(4, () => 0.25);
    expect(picked.length).toBe(4);
    expect(new Set(picked).size).toBe(4);
    for (const p of picked) {
      expect(DAILY_SMALL_TALK_PROMPTS).toContain(p);
    }
  });
});
