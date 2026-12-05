import { describe, expect, it } from 'vitest';
import { normaliseRepo, packageKey, shortHash, uuidv7 } from './keys';

describe('packageKey', () => {
  it('joins and lower-cases the parts', () => {
    expect(packageKey('skill', 'skills_sh', 'Leonxlnx/taste-skill', 'design-taste-frontend')).toBe(
      'skill:skills_sh:leonxlnx/taste-skill:design-taste-frontend',
    );
  });
});

describe('normaliseRepo', () => {
  it.each([
    ['https://github.com/Leonxlnx/taste-skill.git', 'leonxlnx/taste-skill'],
    ['git@github.com:Leonxlnx/taste-skill', 'leonxlnx/taste-skill'],
    ['Leonxlnx/taste-skill/', 'leonxlnx/taste-skill'],
    ['not-a-repo', null],
    [undefined, null],
  ])('%s -> %s', (input, expected) => {
    expect(normaliseRepo(input)).toBe(expected);
  });
});

describe('shortHash', () => {
  it('is stable and 8 hex chars', () => {
    expect(shortHash('abc')).toBe(shortHash('abc'));
    expect(shortHash('abc')).toMatch(/^[0-9a-f]{8}$/);
    expect(shortHash('abc')).not.toBe(shortHash('abd'));
  });
});

describe('uuidv7', () => {
  it('is a v7 UUID that sorts by time', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});
