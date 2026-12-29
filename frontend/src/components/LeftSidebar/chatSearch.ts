// Merlin (AST-587): ranks the user's chats against what they typed in the search dialog.
import type { ChainlitAPI } from '@chainlit/react-client';

export interface ChatTitle {
  id: string;
  name?: string | null;
  createdAt?: string | null;
  lastActivityAt?: string | null;
  // An AI summary and search terms, when the server has them for this chat.
  summary?: string;
  keywords?: string[];
}

export type Range = [start: number, end: number];

export interface ChatMatch {
  chat: ChatTitle;
  ranges: Range[]; // the matched parts of the name, in order and not overlapping
  // What matched in the summary and keywords, when the name alone does not explain the result.
  details?: { text: string; ranges: Range[] };
}

export const MAX_RESULTS = 50;
const SNIPPET_LEAD = 30;
const VISIBLE_CHARS = 80;

// Higher is better; a term counts with its best hit in the name.
const WHOLE_WORD = 100;
const WORD_START = 80;
const INSIDE_WORD = 40;
const MISSPELLED = 30;
// A hit in the summary or keywords counts for less than the same hit in the name.
const DETAILS_WEIGHT = 0.5;

export async function fetchChatTitles(api: ChainlitAPI): Promise<ChatTitle[]> {
  const res = await api.get('/chat-groups/titles');
  return (await res.json()).data.threads;
}

// Text can hold an accent as a separate character (names from Mac files do); join it to its letter first.
const joinAccents = (text: string) => text.normalize('NFC');

// Lower case, no accents, punctuation as spaces. Keeps every character at its place, so that a
// match in the folded text is the same range in the name.
export function fold(text: string): string {
  return text
    .replace(/[^a-zA-Z0-9]/g, (char) => {
      if (char.charCodeAt(0) < 128) return ' ';
      const base = char.normalize('NFD')[0].toLowerCase()[0];
      return /[\p{L}\p{N}]/u.test(base) ? base : ' ';
    })
    .toLowerCase();
}

function wordsOf(folded: string): { text: string; start: number }[] {
  return [...folded.matchAll(/[^ ]+/g)].map((m) => ({
    text: m[0],
    start: m.index!
  }));
}

// Edits (insert, delete, replace, swap neighbours) between two words, or limit + 1 when over it.
export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(
        last[j] + 1,
        row[j - 1] + 1,
        last[j - 1] + (same ? 0 : 1)
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
      }
    }
    beforeLast = last;
    last = row;
  }
  return Math.min(last[b.length], limit + 1);
}

interface IndexedText {
  folded: string;
  words: { text: string; start: number }[];
}

interface IndexedChat {
  chat: ChatTitle;
  name: IndexedText;
  detailsText: string;
  details: IndexedText;
  time: number;
}

function indexText(text: string): IndexedText {
  const folded = fold(text);
  return { folded, words: wordsOf(folded) };
}

interface Hit {
  score: number;
  range: Range;
}

function directHit(term: string, { folded, words }: IndexedText): Hit | null {
  let prefix: Hit | null = null;
  for (const { text, start } of words) {
    if (text === term) {
      return { score: WHOLE_WORD, range: [start, start + term.length] };
    }
    if (!prefix && text.startsWith(term)) {
      prefix = { score: WORD_START, range: [start, start + term.length] };
    }
  }
  if (prefix) return prefix;
  // One letter or digit is inside nearly every name.
  const at = term.length > 1 ? folded.indexOf(term) : -1;
  return at < 0 ? null : { score: INSIDE_WORD, range: [at, at + term.length] };
}

function misspelledHit(term: string, { words }: IndexedText): Hit | null {
  // Numbers are case or form numbers: one digit off is a different one.
  if (term.length < 4 || /\p{N}/u.test(term)) return null;
  const limit = term.length < 8 ? 1 : 2;
  const word = words.find(
    ({ text }) =>
      text[0] === term[0] && editDistance(term, text, limit) <= limit
  );
  return (
    (word && {
      score: MISSPELLED,
      range: [word.start, word.start + word.text.length]
    }) ||
    null
  );
}

function mergeRanges(ranges: Range[]): Range[] {
  const merged: Range[] = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export class ChatSearch {
  private chats: IndexedChat[];

  constructor(titles: ChatTitle[]) {
    this.chats = titles
      .map((title) => {
        // The joined text is also the one shown, so that the matched ranges fit it.
        const chat = { ...title, name: title.name && joinAccents(title.name) };
        const time = Date.parse(chat.lastActivityAt || chat.createdAt || '');
        const detailsText = joinAccents(
          [chat.summary, chat.keywords?.join(', ')].filter(Boolean).join(' · ')
        );
        return {
          chat,
          name: indexText(chat.name || ''),
          detailsText,
          details: indexText(detailsText),
          time: time || 0
        };
      })
      .sort((a, b) => b.time - a.time);
  }

  recent(count: number): ChatTitle[] {
    return this.chats.slice(0, count).map(({ chat }) => chat);
  }

  // Best match first; equally good matches keep the most recent first. Chats with every term come
  // back alone when there are any, then chats with every term allowing for typos, then with some terms.
  find(query: string): ChatMatch[] {
    const words = wordsOf(fold(joinAccents(query))).map((w) => w.text);
    const terms = [...new Set(words)];
    if (!terms.length) return [];
    // Terms hold only letters and digits, so they are safe in a pattern.
    const phrase = new RegExp(`(^| )(${words.join(' +')})`);
    const orMisspelled = (term: string, text: IndexedText) =>
      directHit(term, text) || misspelledHit(term, text);

    for (const [hitFor, needed] of [
      [directHit, terms.length],
      [orMisspelled, terms.length],
      [orMisspelled, 1]
    ] as const) {
      const found: (ChatMatch & { score: number })[] = [];
      for (const chat of this.chats) {
        const inName: Range[] = [];
        const inDetails: Range[] = [];
        let matched = 0;
        let score = 0;
        for (const term of terms) {
          const name = hitFor(term, chat.name);
          const details = name ? null : hitFor(term, chat.details);
          if (name) inName.push(name.range);
          if (details) inDetails.push(details.range);
          if (name || details) matched++;
          score += name?.score ?? (details?.score ?? 0) * DETAILS_WEIGHT;
        }
        if (matched < needed) continue;
        score /= terms.length;

        const together = phrase.exec(chat.name.folded);
        let ranges = inName;
        if (together) {
          const { folded } = chat.name;
          const start = together.index + together[1].length;
          const end = start + together[2].length;
          ranges = [[start, end]];
          const before = folded.slice(0, start).trim();
          const after = folded.slice(end);
          // Less when it stops inside a word: "i-140" is not quite "I-1400".
          const wholeWords = !after || after[0] === ' ';
          score += (wholeWords ? 20 : 10) + (before ? 0 : 5);
          if (!before && !after.trim()) score += 20;
        } else if (inDetails.length && phrase.test(chat.details.folded)) {
          score += 10;
        }
        if (inName.length) {
          // Between equal hits, the name that is mostly the query beats a long first message.
          const nameLength = chat.name.words.reduce(
            (n, w) => n + w.text.length,
            0
          );
          score += 10 * Math.min(1, terms.join('').length / nameLength);
        }
        found.push({
          chat: chat.chat,
          ranges: mergeRanges(ranges),
          details: inDetails.length
            ? { text: chat.detailsText, ranges: mergeRanges(inDetails) }
            : undefined,
          score
        });
      }
      if (found.length) {
        return found
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_RESULTS)
          .map(({ chat, ranges, details }) => ({ chat, ranges, details }));
      }
    }
    return [];
  }
}

// A text cut into matched and unmatched parts. A text whose first match is too far along to be seen
// starts shortly before that match.
export function markedParts(
  text: string,
  ranges: Range[]
): { text: string; matched: boolean }[] {
  let position = 0;
  const parts: { text: string; matched: boolean }[] = [];
  if (ranges.length && ranges[0][1] > VISIBLE_CHARS) {
    const wanted = Math.max(0, ranges[0][0] - SNIPPET_LEAD);
    const space = text.slice(wanted, ranges[0][0]).search(/\s/);
    position = space < 0 ? wanted : wanted + space + 1;
    parts.push({ text: '…', matched: false });
  }
  for (const [start, end] of ranges) {
    if (start > position) {
      parts.push({ text: text.slice(position, start), matched: false });
    }
    parts.push({ text: text.slice(start, end), matched: true });
    position = end;
  }
  if (position < text.length) {
    parts.push({ text: text.slice(position), matched: false });
  }
  return parts;
}
