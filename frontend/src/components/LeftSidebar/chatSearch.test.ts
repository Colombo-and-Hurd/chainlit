import { describe, expect, it } from 'vitest';

import {
  ChatSearch,
  ChatTitle,
  MAX_RESULTS,
  editDistance,
  fold,
  markedParts
} from './chatSearch';

// Listed oldest first, so an order that follows recency is the reverse of the list.
const chats = (...names: (string | null)[]): ChatTitle[] =>
  names.map((name, i) => ({
    id: String(i),
    name,
    createdAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString()
  }));
const find = (query: string, ...names: (string | null)[]) =>
  new ChatSearch(chats(...names)).find(query).map((m) => m.chat.name);

describe('ChatSearch', () => {
  it('orders by relevance, not by recency', () => {
    expect(
      find(
        'garcia letter',
        'Garcia letter',
        'Garcia letter for the second exhibit',
        'Draft of the Garcia letter',
        'Letter about Maria Garcia',
        'Garcialetters',
        'Lunch menu'
      )
    ).toEqual([
      'Garcia letter',
      'Garcia letter for the second exhibit',
      'Draft of the Garcia letter',
      'Letter about Maria Garcia',
      'Garcialetters'
    ]);
  });

  it('ranks a whole word over the start of a word over the inside of one', () => {
    expect(find('art', 'Modern art', 'Article one', 'Smart plan')).toEqual([
      'Modern art',
      'Article one',
      'Smart plan'
    ]);
  });

  it('puts the most recent first between equal matches', () => {
    const search = new ChatSearch([
      { id: 'old', name: 'Visa', createdAt: '2026-01-01T00:00:00Z' },
      {
        id: 'active',
        name: 'Visa',
        createdAt: '2025-01-01T00:00:00Z',
        lastActivityAt: '2026-03-01T00:00:00Z'
      },
      { id: 'new', name: 'Visa', createdAt: '2026-02-01T00:00:00Z' }
    ]);
    expect(search.find('visa').map((m) => m.chat.id)).toEqual([
      'active',
      'new',
      'old'
    ]);
    expect(search.recent(2).map((c) => c.id)).toEqual(['active', 'new']);
  });

  it('ignores case, accents, punctuation and word order', () => {
    expect(find('nunez', 'Dr. NÚÑEZ, José')).toHaveLength(1);
    expect(find('jose núñez', 'Dr. NÚÑEZ, José')).toHaveLength(1);
    expect(find('i-140', 'Form I 140', 'I-1400')).toEqual([
      'Form I 140',
      'I-1400'
    ]);
    expect(find('c++ (a|b', 'c a b')).toHaveLength(1);
  });

  it('forgives typos in words only when nothing matches as typed', () => {
    expect(find('garica', 'Garcia letter', 'Other')).toEqual(['Garcia letter']);
    expect(find('garcia', 'Garcia', 'Garcka')).toEqual(['Garcia']);
    expect(find('2024', 'Case 2025')).toEqual([]);
  });

  it('falls back to chats with some of the words, best first', () => {
    expect(
      find(
        'smith recommendation letter',
        'Smith recommendation',
        'Smith',
        'Tax'
      )
    ).toEqual(['Smith recommendation', 'Smith']);
  });

  it('copes with untitled chats, blank queries and no match', () => {
    expect(find('letter', null, '')).toEqual([]);
    expect(find('  -- ', 'Letter')).toEqual([]);
    expect(find('zzz', 'Letter')).toEqual([]);
  });

  it('returns a bounded list', () => {
    const names = Array.from({ length: 80 }, (_, i) => `Letter ${i}`);
    expect(find('letter', ...names)).toHaveLength(MAX_RESULTS);
  });
});

describe('ChatSearch with summaries', () => {
  const withSummaries = new ChatSearch([
    {
      id: 'summary',
      name: 'hi, can you help me',
      createdAt: '2026-03-01T00:00:00Z',
      summary: 'Recommendation letter for Garcia in the EB-2 case.',
      keywords: ['Maria Garcia', 'IOE0912345678']
    },
    { id: 'name', name: 'Garcia', createdAt: '2025-01-01T00:00:00Z' }
  ]);
  const ids = (query: string) =>
    withSummaries.find(query).map((m) => m.chat.id);

  it('finds a chat by its contents, after chats that match by name', () => {
    expect(ids('garcia')).toEqual(['name', 'summary']);
    expect(ids('recommendation letter')).toEqual(['summary']);
    expect(ids('ioe0912345678')).toEqual(['summary']);
  });

  it('combines words from the name and the summary', () => {
    const [match] = withSummaries.find('help garcia');
    expect(match.chat.id).toBe('summary');
    expect(match.ranges).toHaveLength(1);
    expect(match.details!.ranges).toHaveLength(1);
  });

  it('says what matched only when it was not the name', () => {
    const [byName, bySummary] = withSummaries.find('garcia');
    expect(byName.details).toBeUndefined();
    expect(bySummary.details!.text).toContain('Garcia');
  });
});

describe('accents stored as separate characters', () => {
  const split = (text: string) => text.normalize('NFD');
  const marked = (text: string, ranges: [number, number][]) =>
    markedParts(text, ranges)
      .filter((part) => part.matched)
      .map((part) => part.text);

  it.each(['nunez', 'núñez', split('núñez')])('finds the name with %j', (q) => {
    const [match] = new ChatSearch(chats(split('Carta de José Núñez'))).find(q);
    expect(marked(match.chat.name!, match.ranges)).toEqual(['Núñez']);
  });

  it('finds and marks it in the summary and keywords', () => {
    const [chat] = chats('Untitled');
    const [match] = new ChatSearch([
      { ...chat, summary: split('Letter for José'), keywords: [split('Núñez')] }
    ]).find('jose nunez');
    expect(marked(match.details!.text, match.details!.ranges)).toEqual([
      'José',
      'Núñez'
    ]);
  });
});

describe('fold and editDistance', () => {
  it('keeps every character in place', () => {
    for (const text of ['Ünïcode', 'İstanbul ﬁx', 'a😀b', '한글']) {
      expect(fold(text)).toHaveLength(text.length);
    }
  });

  it('counts swapped neighbours as one edit', () => {
    expect(editDistance('garica', 'garcia', 2)).toBe(1);
    expect(editDistance('abc', 'xyz', 1)).toBe(2);
  });
});

describe('markedParts', () => {
  const parts = (query: string, name: string) =>
    markedParts(name, new ChatSearch(chats(name)).find(query)[0].ranges);

  it('marks what matched in the original text', () => {
    expect(parts('nunez', 'For Núñez, now')).toEqual([
      { text: 'For ', matched: false },
      { text: 'Núñez', matched: true },
      { text: ', now', matched: false }
    ]);
  });

  it('starts near a match that is far into a long name', () => {
    const shown = parts('garcia', `${'word '.repeat(60)}for Garcia today`);
    expect(shown[0].text).toBe('…');
    expect(shown.find((p) => p.matched)!.text).toBe('Garcia');
    expect(shown.map((p) => p.text).join('').length).toBeLessThan(60);
  });
});
