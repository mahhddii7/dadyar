import { normalizeText } from "./values";

const stopwords = new Set("از به در که این آن را با برای یک یا و چه چی کی درباره مورد گفت بگو شده است هستند دارد بود لطفا من رو کدام کدوم فایل فایلها سند متن گفته the a of is what who which and or in to".split(" "));
function words(text: string) {
  return (normalizeText(text).match(/[\p{L}\p{N}]+(?:[-_/][\p{L}\p{N}]+)*/gu) ?? [])
    .map(word => word.length > 4 ? word.replace(/(?:هایی|های|ها)$/u, "") : word)
    .filter(word => !stopwords.has(word) && (word.length > 1 || /\d/.test(word)));
}

// BM25 scores rare identifiers and domain terms above common document words.
export function rankPassages<T extends { text: string }>(chunks: T[], question: string, limit: number) {
  const query = [...new Set(words(question))];
  if (!query.length || !chunks.length) return [];
  const wanted = new Set(query);
  const frequency = new Map<string, number>();
  let totalWords = 0;
  const docs = chunks.map(chunk => {
    const tokens = words(chunk.text);
    const counts = new Map<string, number>();
    for (const token of tokens) if (wanted.has(token)) counts.set(token, (counts.get(token) ?? 0) + 1);
    for (const token of counts.keys()) frequency.set(token, (frequency.get(token) ?? 0) + 1);
    totalWords += tokens.length;
    return {chunk, length:tokens.length, counts};
  });
  const avg = Math.max(1, totalWords / docs.length);
  const phrase = normalizeText(question);
  return docs.map(({chunk, length, counts}, i) => {
    let score = 0;
    for (const [term, count] of counts) {
      const f = frequency.get(term)!;
      const weight = Math.log1p((docs.length - f + .5)/(f + .5));
      score += weight * count * 2.2 / (count + 1.2 * (.25 + .75 * length / avg));
    }
    if (score && normalizeText(chunk.text).includes(phrase)) score += 1;
    return {chunk, score, i};
  }).filter(x => x.score > 0).sort((a,b) => b.score - a.score || a.i - b.i).slice(0, limit).map(x => x.chunk);
}
