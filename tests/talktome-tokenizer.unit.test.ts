import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DAILY_SMALL_TALK_PROMPTS, pickRandomPrompts } from '../src/lib/talktome/prompts';
import {
  buildByteLevelBpeVocab,
  decodeByteLevelBpeIds,
  encodeByteLevelBpeText,
  encodePyramidTurns,
} from '../src/lib/talktome/talktome-engine';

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

describe('Talk2MePyramid ByteLevel BPE (robyn-i-tokenizer.json)', () => {
  const robynTokPath = resolve(
    process.cwd(),
    'public/Talk2Me/talktome-robyn-immediately/robyn-i-tokenizer.json'
  );
  const robynTokJson = JSON.parse(readFileSync(robynTokPath, 'utf8')) as Record<string, unknown>;
  const bpe = buildByteLevelBpeVocab(robynTokJson);

  it('loads 8,192 vocab entries and Pyramid special role tokens', () => {
    expect(bpe.tokenToId.size).toBe(8192);
    expect(bpe.padId).toBe(0);
    expect(bpe.eosId).toBe(3);
    expect(bpe.userId).toBe(4);
    expect(bpe.botId).toBe(5);
  });

  it('round-trips conversational English text via ByteLevel BPE', () => {
    const sample = "Hey, how's your day going so far?";
    const ids = encodeByteLevelBpeText(sample, bpe);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThan(sample.length);
    expect(decodeByteLevelBpeIds(ids, bpe)).toBe(sample);
  });

  it('formats multi-turn prompts with <user>, <bot>, and <eos> within 1024 context budget', () => {
    const seq = encodePyramidTurns(
      [
        { role: 'user', text: 'Hi!' },
        { role: 'assistant', text: 'Hey there!' },
        { role: 'user', text: 'How is it going?' },
      ],
      bpe,
      1024
    );
    expect(Number(seq[0])).toBe(bpe.bosId);
    expect(Number(seq[1])).toBe(bpe.userId);
    expect(Number(seq[seq.length - 1])).toBe(bpe.botId);
    expect(seq.some((id) => Number(id) === bpe.eosId)).toBe(true);
  });
});
