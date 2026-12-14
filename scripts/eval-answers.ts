/**
 * Measures how well generated answers cite their sources. Needs the app on :3000 and a model.
 * Retrieval is fixed here (the gold passage plus four others), so only generation is scored.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseCitations } from '../src/lib/grounded-answer';

interface GoldenSet {
  passages: Array<{ id: string; title: string; text: string }>;
  questions: Array<{ id: string; question: string; relevantPassageId: string }>;
}

const APP = process.env.APP_URL || 'http://localhost:3000';
const ANSWERABLE = 24;
const UNANSWERABLE = 12;
const SOURCES = 5;

async function main() {
  const golden = JSON.parse(await readFile('evals/golden-set.json', 'utf8')) as GoldenSet;
  const step = Math.floor(golden.questions.length / ANSWERABLE);
  const cases = golden.questions
    .filter((_, i) => i % step === 0)
    .slice(0, ANSWERABLE)
    .flatMap((q, i) => (i % 2 === 0 ? [{ q, answerable: true }, { q, answerable: false }] : [{ q, answerable: true }]))
    .filter((c, i, all) => c.answerable || all.slice(0, i).filter((x) => !x.answerable).length < UNANSWERABLE);

  const rows = [];
  let model = '';
  for (const [n, { q, answerable }] of cases.entries()) {
    const gold = golden.passages.findIndex((p) => p.id === q.relevantPassageId);
    // Distractors sit far from the gold passage, so an unanswerable case really has no answer in it.
    const passages = Array.from({ length: SOURCES - (answerable ? 1 : 0) }, (_, k) =>
      golden.passages[(gold + 7 * (k + 1)) % golden.passages.length]
    );
    const goldAt = answerable ? n % SOURCES : -1;
    if (answerable) passages.splice(goldAt, 0, golden.passages[gold]);

    const startedAt = performance.now();
    const res = await fetch(`${APP}/api/v1/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: q.question,
        sources: passages.map((p, i) => ({ documentName: 'golden.pdf', page: i + 1, content: p.text })),
      }),
    });
    if (!res.ok) throw new Error(`Answer API returned ${res.status}`);
    model = res.headers.get('X-Veritas-Model') ?? model;
    const answer = await res.text();
    const seconds = (performance.now() - startedAt) / 1000;
    const cited = parseCitations(answer, passages.length).flatMap((s) => (s.type === 'citation' ? [s.index] : []));
    const written = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    rows.push({
      id: q.id,
      answerable,
      citedGold: answerable && cited.includes(goldAt + 1),
      onlyGold: answerable && cited.length > 0 && cited.every((c) => c === goldAt + 1),
      cited: cited.length,
      invalid: written.filter((w) => w < 1 || w > passages.length).length,
      seconds: Number(seconds.toFixed(1)),
      answer,
    });
    console.log(`${n + 1}/${cases.length} ${q.id} answerable=${answerable} cited=[${cited}] ${seconds.toFixed(1)}s`);
  }

  const yes = rows.filter((r) => r.answerable);
  const no = rows.filter((r) => !r.answerable);
  const pct = (part: number, whole: number) => Number(((100 * part) / whole).toFixed(1));
  const times = rows.map((r) => r.seconds).sort((a, b) => a - b);
  const summary = {
    model,
    measuredAt: new Date().toISOString().slice(0, 10),
    answerable: yes.length,
    unanswerable: no.length,
    citedCorrectSourcePct: pct(yes.filter((r) => r.citedGold).length, yes.length),
    citedOnlyCorrectSourcePct: pct(yes.filter((r) => r.onlyGold).length, yes.length),
    noCitationWhenUnanswerablePct: pct(no.filter((r) => r.cited === 0).length, no.length),
    invalidCitations: rows.reduce((sum, r) => sum + r.invalid, 0),
    medianSeconds: times[Math.floor(times.length / 2)],
  };
  await writeFile('evals/answer-results.json', `${JSON.stringify({ summary, rows }, null, 2)}\n`);
  console.log(summary);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
