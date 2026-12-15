/**
 * Measures how many sentences of the answers in evals/answer-results.json their sources do not support.
 * A language model does the judging, so it is first scored on claims whose answer is known.
 * Needs an OpenAI-compatible model server; run `npm run eval:answers` first.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { isRefusal, splitClaims } from './lib/claims';
import { percent, wilson } from './lib/rates';

interface Passage {
  id: string;
  text: string;
}
interface AnswerRow {
  id: string;
  answerable: boolean;
  passageIds: string[];
  answer: string;
}
interface JudgeCase {
  passageId: string;
  claim: string;
  supported: boolean;
}

/**
 * uncited: the sources support the sentence but it names none of them.
 * disputed: the judge rejected it against its cited source and accepted it against all of them.
 */
interface JudgedClaim {
  id: string;
  answerable: boolean;
  verdict: 'supported' | 'uncited' | 'disputed' | 'unsupported';
  citedIds: string[];
  text: string;
}

const BASE_URL = process.env.LLM_BASE_URL || 'http://localhost:11434/v1';
const JUDGE = process.env.JUDGE_MODEL || 'qwen2.5:7b';
const API_KEY = process.env.LLM_API_KEY;

const readJson = async <T>(file: string) => JSON.parse(await readFile(file, 'utf8')) as T;

const RULES = [
  'You check claims against a source text.',
  'Reply YES when the source states the claim or the claim follows directly from it. Different wording is fine.',
  'Reply NO when the claim contradicts the source, changes a number, applies the source to something it does not talk about, or adds a fact the source does not give, even if that fact is true.',
  'First write one short sentence comparing the claim with the source. Then write a last line with only YES or NO.',
].join('\n');

async function isSupported(source: string, claim: string): Promise<boolean> {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {}) },
    body: JSON.stringify({
      model: JUDGE,
      temperature: 0,
      max_tokens: 120,
      messages: [
        { role: 'system', content: RULES },
        { role: 'user', content: `Source:\n${source}\n\nClaim:\n${claim}` },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Judge returned ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { choices: Array<{ message: { content: string } }> };
  const verdicts = data.choices[0].message.content.match(/\b(?:YES|NO)\b/g);
  if (!verdicts) throw new Error(`Judge gave no verdict for: ${claim}`);
  return verdicts[verdicts.length - 1] === 'YES';
}

async function main() {
  const { passages } = await readJson<{ passages: Passage[] }>('evals/golden-set.json');
  const textOf = new Map(passages.map((p) => [p.id, p.text]));
  const source = (ids: string[]) => ids.map((id) => textOf.get(id)).join('\n\n');

  const cases = await readJson<JudgeCase[]>('evals/judge-cases.json');
  const judged = [];
  for (const c of cases) judged.push({ ...c, verdict: await isSupported(source([c.passageId]), c.claim) });
  const unsupported = judged.filter((c) => !c.supported);
  const supported = judged.filter((c) => c.supported);
  const judge = {
    model: JUDGE,
    cases: cases.length,
    caughtUnsupportedPct: percent(unsupported.filter((c) => !c.verdict).length, unsupported.length),
    acceptedSupportedPct: percent(supported.filter((c) => c.verdict).length, supported.length),
    mistakes: judged.filter((c) => c.verdict !== c.supported),
  };
  console.log(judge);
  if (process.argv.includes('--judge-only')) return;

  const answers = await readJson<{ summary: { model: string }; rows: AnswerRow[] }>('evals/answer-results.json');
  const claims: JudgedClaim[] = [];
  for (const [n, row] of answers.rows.entries()) {
    for (const { text, cited } of splitClaims(row.answer, row.passageIds.length)) {
      if (isRefusal(text)) continue;
      const citedIds = [...new Set(cited)].map((i) => row.passageIds[i - 1]);
      const byCited = citedIds.length > 0 && (await isSupported(source(citedIds), text));
      // A missing citation is a different fault from a claim that no source supports.
      const verdict = byCited
        ? 'supported'
        : !(await isSupported(source(row.passageIds), text))
          ? 'unsupported'
          : citedIds.length > 0
            ? 'disputed'
            : 'uncited';
      claims.push({ id: row.id, answerable: row.answerable, verdict, citedIds, text });
    }
    console.log(`${n + 1}/${answers.rows.length} ${row.id}`);
  }

  const refused = (row: AnswerRow) => splitClaims(row.answer, row.passageIds.length).every((c) => isRefusal(c.text));
  const yes = answers.rows.filter((r) => r.answerable);
  const no = answers.rows.filter((r) => !r.answerable);
  const rate = (part: number, whole: number) => ({ count: part, of: whole, pct: percent(part, whole), ci95: wilson(part, whole) });
  const group = (answerable: boolean) => {
    const own = claims.filter((c) => c.answerable === answerable);
    return {
      unsupported: rate(own.filter((c) => c.verdict === 'unsupported').length, own.length),
      uncited: rate(own.filter((c) => c.verdict === 'uncited').length, own.length),
      disputed: rate(own.filter((c) => c.verdict === 'disputed').length, own.length),
    };
  };
  const summary = {
    model: answers.summary.model,
    measuredAt: new Date().toISOString().slice(0, 10),
    judge,
    answerInSources: { ...group(true), wronglyRefused: rate(yes.filter(refused).length, yes.length) },
    answerNotInSources: { ...group(false), answeredAnyway: rate(no.filter((r) => !refused(r)).length, no.length) },
  };
  await writeFile('evals/hallucination-results.json', `${JSON.stringify({ summary, claims }, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
