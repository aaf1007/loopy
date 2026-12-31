// Static WordPiece vectors. The model is shared, the query and note vectors live for one turn.
export type MemorySearch = (
  query: string,
  ignored: ReadonlySet<string>,
) => (text: string, match: "keyword" | "semantic") => number;

function normalize(values: Float32Array) {
  let sum = 0;
  for (const value of values) sum += value * value;
  const norm = Math.sqrt(sum) || 1;
  for (let i = 0; i < values.length; i++) values[i] = values[i]! / norm;
  return values;
}

function similarity(a: Float32Array, b: Float32Array) {
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i]! * b[i]!;
  return score;
}

function wordPieces(word: string, vocabulary: ReadonlyMap<string, number>) {
  if (word.length > 64) return [];
  const ids: number[] = [];
  let start = 0;
  while (start < word.length) {
    let end = word.length;
    for (; end > start; end--) {
      const token = (start ? "##" : "") + word.slice(start, end);
      const id = vocabulary.get(token);
      if (id === undefined) continue;
      ids.push(id);
      break;
    }
    if (start === end) return [];
    start = end;
  }
  return ids;
}

export function memorySearch({
  tokens,
  weights,
  width,
}: {
  tokens: readonly string[];
  weights: Float32Array;
  width: number;
}): MemorySearch {
  const vocabulary = new Map(tokens.map((word, index) => [word, index]));

  function embed(text: string, ignored: ReadonlySet<string>) {
    const words =
      text
        .slice(0, 1600)
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .match(/[\p{L}\p{N}]+|[^\p{L}\p{N}\s]/gu) ?? [];
    const sum = new Float32Array(width);
    const terms = new Map<string, Float32Array>();
    for (const word of words.slice(0, 128)) {
      const ids = wordPieces(word, vocabulary);
      if (!ids.length) continue;
      const keep = word.length > 2 && !ignored.has(word) && terms.size < 32 && !terms.has(word);
      const vector = keep ? new Float32Array(width) : null;
      for (const id of ids) {
        const offset = id * width;
        for (let i = 0; i < width; i++) {
          const value = weights[offset + i]!;
          sum[i] = sum[i]! + value;
          if (vector) vector[i] = vector[i]! + value;
        }
      }
      if (vector) terms.set(word, normalize(vector));
    }
    return { sentence: normalize(sum), terms };
  }

  return (query, ignored) => {
    const target = embed(query, ignored);
    return (text, match) => {
      const note = embed(text, ignored);
      const score = similarity(target.sentence, note.sentence);
      if (score < 0.22) return 0;
      if (score >= 0.55) return score;

      // For weak sentence matches, two independent word pairs distinguish a topic
      // from a coincidental shared term such as “window” in a seating preference.
      let strongest = 0;
      let source: string | undefined;
      let destination: string | undefined;
      for (const [left, a] of target.terms) {
        for (const [right, b] of note.terms) {
          const value = similarity(a, b);
          if (value <= strongest) continue;
          strongest = value;
          source = left;
          destination = right;
        }
      }
      if (strongest < 0.36) return 0;
      if (match === "semantic" && strongest >= 0.65 && score >= 0.38) return score;
      const minimum = match === "keyword" ? 0.29 : 0.18;
      for (const [left, a] of target.terms) {
        if (left === source) continue;
        for (const [right, b] of note.terms) {
          if (right !== destination && similarity(a, b) >= minimum) return score;
        }
      }
      return 0;
    };
  };
}
