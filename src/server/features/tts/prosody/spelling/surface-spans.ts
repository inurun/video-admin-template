/**
 * Where kana word surfaces sit in the text they were analyzed from. The analyzer rewrites the
 * text it reads: Latin letters and digits come back full-width (Google → Ｇｏｏｇｌｅ), and numbers
 * are spelled in kanji, often over several words (1600 → 千|六|百, 3.8 → 三|．|八).
 */
export type SurfaceSpan = {
  at: number;
  end: number;
  /** Positions in the surfaces list; more than one word when a number in kanji spans them. */
  first: number;
  last: number;
};

const NUMERAL = /^[〇零一二三四五六七八九十百千万億兆．.・点]$/u;
const KANJI_DIGITS = "〇一二三四五六七八九";
const SMALL_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const LARGE_UNITS: Record<string, number> = { 万: 1e4, 億: 1e8, 兆: 1e12 };
const POINT = /[．.・点]/u;
const DIGIT_RUN = /^\d+(?:[.,]\d+)*/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;

function fold(text: string) {
  return text.normalize("NFKC").toLowerCase();
}

/** Only spaces, punctuation and symbols, which the analyzer drops between words. */
export function isGap(text: string) {
  return !WORD_CHAR.test(fold(text));
}

function kanjiDigit(char: string) {
  const digit = char === "零" ? 0 : KANJI_DIGITS.indexOf(char);
  return digit < 0 ? undefined : digit;
}

function kanjiInteger(kanji: string) {
  if (![...kanji].some((char) => SMALL_UNITS[char] || LARGE_UNITS[char])) {
    const digits = [...kanji].map(kanjiDigit);
    return digits.length === 0 || digits.includes(undefined) ? undefined : Number(digits.join(""));
  }
  let total = 0;
  let section = 0;
  let digit: number | undefined;
  for (const char of kanji) {
    const small = SMALL_UNITS[char];
    const large = LARGE_UNITS[char];
    if (small) {
      section += (digit ?? 1) * small;
      digit = undefined;
    } else if (large) {
      total += (section + (digit ?? 0)) * large;
      section = 0;
      digit = undefined;
    } else {
      if (digit !== undefined) {
        return undefined;
      }
      digit = kanjiDigit(char);
      if (digit === undefined) {
        return undefined;
      }
    }
  }
  return total + section + (digit ?? 0);
}

function kanjiNumber(kanji: string) {
  const [integer = "", fraction, extra] = kanji.split(POINT);
  if (extra !== undefined) {
    return undefined;
  }
  const whole = kanjiInteger(integer);
  if (whole === undefined || fraction === undefined) {
    return whole;
  }
  const digits = [...fraction].map(kanjiDigit);
  return digits.length === 0 || digits.includes(undefined)
    ? undefined
    : Number(`${whole}.${digits.join("")}`);
}

/** The folded surfaces one character at a time; `starts[i]` is where word `i` begins. */
type Stream = { chars: { char: string; word: number }[]; starts: number[] };

function streamOf(surfaces: readonly string[]): Stream {
  const chars: Stream["chars"] = [];
  const starts: number[] = [];
  for (const [word, surface] of surfaces.entries()) {
    starts.push(chars.length);
    chars.push(...[...fold(surface)].map((char) => ({ char, word })));
  }
  starts.push(chars.length);
  return { chars, starts };
}

function charsOf(stream: Stream, from: number, to: number) {
  return stream.chars
    .slice(from, to)
    .map(({ char }) => char)
    .join("");
}

/** The word that ends right before stream position `s`, if one does. */
function wordEndingAt(stream: Stream, s: number) {
  const word = stream.chars[s - 1]?.word;
  return word !== undefined && stream.starts[word + 1] === s ? word : undefined;
}

/** The text position after `count` folded characters from `t` (digits fold one to one). */
function offsetAfter(text: string, t: number, count: number) {
  let at = t;
  for (let i = 0; i < count; i += 1) {
    at += String.fromCodePoint(text.codePointAt(at)!).length;
  }
  return at;
}

/** Digits in the text read as kanji numerals in the stream: the new stream and text positions. */
function matchNumber(text: string, stream: Stream, s: number, t: number) {
  const digits = DIGIT_RUN.exec(fold(text.slice(t, t + 64)))?.[0];
  if (!digits || !NUMERAL.test(stream.chars[s]?.char ?? "")) {
    return undefined;
  }
  let runEnd = s;
  while (runEnd < stream.chars.length && NUMERAL.test(stream.chars[runEnd]!.char)) {
    runEnd += 1;
  }
  const kanjiEnds: number[] = [];
  for (let end = runEnd; end > s; end -= 1) {
    if (end === runEnd || wordEndingAt(stream, end) !== undefined) {
      kanjiEnds.push(end);
    }
  }
  const shorter = [...digits.matchAll(/[.,]/gu)].map((m) => digits.slice(0, m.index)).reverse();
  for (const run of [digits, ...shorter]) {
    const value = Number(run.replaceAll(",", ""));
    const end = kanjiEnds.find((end) => kanjiNumber(charsOf(stream, s, end)) === value);
    if (end !== undefined) {
      return { s: end, t: offsetAfter(text, t, run.length) };
    }
  }
  return undefined;
}

/** Words from `first` read at `at`, ending at a word end; a number may take several words. */
function matchAt(text: string, stream: Stream, at: number, first: number): SurfaceSpan | undefined {
  const start = stream.starts[first]!;
  if (start === stream.starts[first + 1]) {
    return undefined;
  }
  let s = start;
  let t = at;
  for (;;) {
    const last = s > start ? wordEndingAt(stream, s) : undefined;
    if (last !== undefined) {
      return { at, end: t, first, last };
    }
    const number = matchNumber(text, stream, s, t);
    if (number) {
      ({ s, t } = number);
      continue;
    }
    if (t >= text.length) {
      return undefined;
    }
    const char = String.fromCodePoint(text.codePointAt(t)!);
    const folded = fold(char);
    if (!folded || charsOf(stream, s, s + [...folded].length) !== folded) {
      return undefined;
    }
    s += [...folded].length;
    t += char.length;
  }
}

/**
 * Spans of the text that the surfaces read, left to right. Each word is looked for from where
 * the previous one ended, so gaps in between are skipped; a word found nowhere has no span.
 */
export function matchSurfaces(text: string, surfaces: readonly string[]) {
  const stream = streamOf(surfaces);
  const spans: SurfaceSpan[] = [];
  let cursor = 0;
  let word = 0;
  while (word < surfaces.length) {
    let span: SurfaceSpan | undefined;
    for (let at = cursor; at < text.length && !span; at += 1) {
      span = matchAt(text, stream, at, word);
    }
    if (!span) {
      word += 1;
      continue;
    }
    spans.push(span);
    cursor = span.end;
    word = span.last + 1;
  }
  return spans;
}
