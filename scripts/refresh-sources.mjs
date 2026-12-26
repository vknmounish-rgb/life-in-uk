import { readFile, writeFile } from 'node:fs/promises';

const apiUrl = 'https://www.gov.uk/api/content/life-in-the-uk-test';
const outputPath = new URL('../data/source-status.json', import.meta.url);
const response = await fetch(apiUrl, {
  headers: { accept: 'application/json', 'user-agent': 'LifeInTheUKPracticeSourceChecker/1.0' },
  signal: AbortSignal.timeout(20000)
});
if (!response.ok) throw new Error(`GOV.UK content API returned HTTP ${response.status}`);
const data = await response.json();
if (!data.title || !data.base_path) throw new Error('Unexpected GOV.UK content API response');

let previous = null;
try { previous = JSON.parse(await readFile(outputPath, 'utf8')); } catch { /* first run */ }
const publicUpdatedAt = data.public_updated_at || null;
const apiUpdatedAt = data.updated_at || null;
const changed = Boolean(previous?.apiUpdatedAt && apiUpdatedAt && previous.apiUpdatedAt !== apiUpdatedAt);
const result = {
  schemaVersion: 1,
  checkedAt: new Date().toISOString(),
  publicUpdatedAt,
  apiUpdatedAt,
  sourceUrl: `https://www.gov.uk${data.base_path}`,
  apiUrl,
  title: data.title,
  sourceChangedSinceLastCheck: changed,
  reviewNote: changed
    ? 'The official GOV.UK content record changed since the previous automated check. Review relevant test guidance before changing the practice bank.'
    : 'No change detected in the official GOV.UK content record. This is a source check, not a question-bank feed.',
  important: 'The Home Office does not publish the live exam question bank. This API checks official guidance metadata only.'
};
await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({checkedAt:result.checkedAt,publicUpdatedAt,apiUpdatedAt,changed},null,2));
