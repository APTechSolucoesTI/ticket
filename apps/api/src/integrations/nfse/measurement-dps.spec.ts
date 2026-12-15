import { fiscalTimestamp } from './measurement-dps';

describe('data fiscal da DPS', () => {
  it('usa o deslocamento ASCII de São Paulo e ajusta o dia local', () => {
    const instant = Date.parse('2026-12-15T01:30:45.123Z');
    expect(fiscalTimestamp(instant)).toBe('2026-12-14T22:30:45-03:00');
  });
});
