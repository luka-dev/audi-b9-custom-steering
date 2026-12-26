import { describe, expect, it } from 'vitest';
import { getOemReferenceParsed, getSamplingXUnion } from '../core/oemReferences';

describe('getSamplingXUnion', () => {
  it('merges native curve14 X breakpoints across A/S 0853 and RS5 0848 in ascending unique order', () => {
    const asParsed = getOemReferenceParsed('a5_0853');
    const rsParsed = getOemReferenceParsed('rs5_0848');

    const union0 = getSamplingXUnion(asParsed, rsParsed, 'curve14', 2, 0);
    for (let i = 1; i < union0.length; i++) {
      expect(union0[i]).toBeGreaterThan(union0[i - 1]);
    }
    expect(union0).toContain(4506);

    const union102 = getSamplingXUnion(asParsed, rsParsed, 'curve14', 2, 102);
    expect(union102.length).toBeGreaterThan(10);
    for (let i = 1; i < union102.length; i++) {
      expect(union102[i]).toBeGreaterThan(union102[i - 1]);
    }
    expect(union102).toContain(1362);
    expect(union102).toContain(5028);
    expect(union102).toContain(8704);
  });
});
