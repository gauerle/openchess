import { rename, writeFile } from 'node:fs/promises';
import { comparePages, PREFIX, SOURCE, titleKey, type IndexPage, type WikibooksIndexFile } from './wikibooks-titles';

/*
 * Builds `data/wikibooks/index.json` (DIRECTIVES.md §6, shaping W-B): lists the non-redirect pages
 * under "Chess Opening Theory/" with the MediaWiki API, one request at a time, replays each
 * title's moves into a position key, and keeps the title, the key and the wikitext length. Page
 * text is never stored: the app fetches excerpts live, with their credit.
 *
 * Run by hand, like the bundle build:
 *   pnpm --filter @opening-trainer/core wikibooks-index
 * which writes ../../data/wikibooks/index.json. With no argument the JSON goes to stdout. Titles
 * that do not replay are listed on stderr.
 */

const API = 'https://en.wikibooks.org/w/api.php';
const AGENT = 'OpeningTrainer/0.1 (open-source chess opening trainer; https://github.com/gauerle/openchess)';

interface ApiPage {
  title: string;
  length: number;
  redirect?: boolean;
}

interface ApiResponse {
  continue?: Record<string, string>;
  query?: { pages?: ApiPage[] };
  error?: { code: string; info: string };
}

/** Every non-redirect page under the prefix, following `continue`, one request at a time. */
async function listPages(): Promise<ApiPage[]> {
  const pages: ApiPage[] = [];
  let next: Record<string, string> | undefined = {};
  let requests = 0;
  while (next) {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      generator: 'allpages',
      gapprefix: PREFIX,
      gapnamespace: '0',
      gapfilterredir: 'nonredirects',
      gaplimit: 'max',
      prop: 'info',
      ...next,
    });
    const response = await fetch(`${API}?${params}`, { headers: { 'Api-User-Agent': AGENT, 'User-Agent': AGENT } });
    requests++;
    if (!response.ok) throw new Error(`HTTP ${response.status} from the Wikibooks API`);
    const body = (await response.json()) as ApiResponse;
    if (body.error) throw new Error(`Wikibooks API: ${body.error.code}: ${body.error.info}`);
    pages.push(...(body.query?.pages ?? []).filter((p) => !p.redirect));
    next = body.continue;
  }
  process.stderr.write(`${requests} requests, ${pages.length} pages\n`);
  return pages;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** One page per line, so a rebuild shows as a readable diff. */
function format(index: WikibooksIndexFile): string {
  const pages = index.pages.map((p) => `    ${JSON.stringify({ title: p.title, key: p.key, length: p.length })}`);
  return [
    '{',
    `  "source": ${JSON.stringify(index.source)},`,
    `  "built": ${JSON.stringify(index.built)},`,
    '  "pages": [',
    pages.join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const out = process.argv[2];
  const listed = await listPages();
  const pages: IndexPage[] = [];
  const failed: string[] = [];
  for (const page of listed) {
    const replayed = titleKey(page.title);
    if ('key' in replayed) pages.push({ title: page.title, key: replayed.key, length: page.length });
    else failed.push(`${page.title}: ${replayed.error}`);
  }
  pages.sort(comparePages);
  const keys = new Set(pages.map((p) => p.key)).size;
  process.stderr.write(`${pages.length} pages replay into ${keys} distinct positions; ${failed.length} do not:\n`);
  for (const line of failed.sort()) process.stderr.write(`  ${line}\n`);
  const text = format({ source: SOURCE, built: today(), pages });
  if (!out) {
    process.stdout.write(text);
    return;
  }
  // Written beside the target first, so a failed run leaves the old index in place.
  await writeFile(`${out}.tmp`, text, 'utf8');
  await rename(`${out}.tmp`, out);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
