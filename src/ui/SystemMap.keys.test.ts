/** The galactic chart's M: a key on the chart, a letter in its search field. */
import { describe, expect, it } from 'vitest';

import { stowsGalaxy } from './SystemMap';

describe('stowsGalaxy', () => {
  it('Given the chart has the keys, When M is pressed, Then it stows; other keys do not', () => {
    expect(stowsGalaxy({ code: 'KeyM', target: { tagName: 'BODY' } })).toBe(true);
    expect(stowsGalaxy({ code: 'KeyM', target: null })).toBe(true);
    expect(stowsGalaxy({ code: 'KeyN', target: null })).toBe(false);
  });

  it('Given a name is typed in the search field, When it has an M, Then the chart stays', () => {
    expect(stowsGalaxy({ code: 'KeyM', target: { tagName: 'INPUT' } })).toBe(false);
  });
});
