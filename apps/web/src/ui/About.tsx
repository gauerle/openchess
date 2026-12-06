import type { ReactNode } from 'react';

const STOCKFISH_LICENCE = `${import.meta.env.BASE_URL}stockfish/Copying.txt`;

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-amber-800 underline">
      {children}
    </a>
  );
}

interface Library {
  name: string;
  href: string;
  licence: string;
  use: string;
}

/** The libraries the app ships besides Stockfish, with their licences (DIRECTIVES.md §11). */
const LIBRARIES: Library[] = [
  {
    name: 'chessground',
    href: 'https://github.com/lichess-org/chessground',
    licence: 'GPL-3.0-or-later',
    use: 'the board, with the cburnett pieces by Colin M.L. Burnett (shipped in chessground under its licence; Lichess credits them GPLv2+)',
  },
  { name: 'chessops', href: 'https://github.com/niklasf/chessops', licence: 'GPL-3.0-or-later', use: 'chess rules' },
  { name: 'ts-fsrs', href: 'https://github.com/open-spaced-repetition/ts-fsrs', licence: 'MIT', use: 'review scheduling (FSRS)' },
  { name: 'sql.js', href: 'https://github.com/sql-js/sql.js', licence: 'MIT', use: 'reading the opening data' },
  { name: 'Dexie', href: 'https://github.com/dexie/Dexie.js', licence: 'Apache-2.0', use: 'storage in this browser' },
  { name: 'React', href: 'https://github.com/facebook/react', licence: 'MIT', use: 'the interface' },
  { name: 'Workbox', href: 'https://github.com/GoogleChrome/workbox', licence: 'MIT', use: 'offline use' },
  { name: 'Tailwind CSS', href: 'https://github.com/tailwindlabs/tailwindcss', licence: 'MIT', use: 'styles' },
];

/** The About screen: licences, sources and credits (DIRECTIVES.md §11). */
export function About() {
  return (
    <section className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">About</h1>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">This app</h2>
        <p>
          Opening Trainer is free software under the{' '}
          <Link href="https://www.gnu.org/licenses/agpl-3.0.html">GNU Affero General Public License 3.0</Link>
          . Source code: <Link href="https://github.com/gauerle/openchess">github.com/gauerle/openchess</Link>.
        </p>
        <p className="text-sm text-stone-700">
          Your review log, repertoire and settings stay in this browser; use Backup to keep a copy. The app asks
          Lichess for evaluations of positions and Wikibooks for opening pages.
        </p>
      </div>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Stockfish</h2>
        <p>
          Evaluations not found in the opening data or the Lichess cloud come from Stockfish 19, run in your browser
          (the lite single-threaded build of{' '}
          <Link href="https://github.com/nmrugg/stockfish.js/tree/v19.0.1">Stockfish.js 19.0.1</Link> by Nathan Rugg
          (© Chess.com, LLC), from the{' '}
          <Link href="https://www.npmjs.com/package/stockfish/v/19.0.1">stockfish npm package</Link>). Stockfish is
          free software under the GNU General Public License 3.0: <Link href={STOCKFISH_LICENCE}>licence text</Link>.
        </p>
        <ul className="list-inside list-disc text-sm">
          <li>
            Stockfish source: <Link href="https://github.com/official-stockfish/Stockfish/tree/sf_19">official-stockfish/Stockfish</Link>{' '}
            (sf_19), by T. Romstad, M. Costalba, J. Kiiski, G. Linscott and other contributors.
          </li>
          <li>
            Stockfish.js source:{' '}
            <Link href="https://github.com/nmrugg/stockfish.js/tree/v19.0.1">nmrugg/stockfish.js</Link> (v19.0.1).
          </li>
          <li>
            Neural network by Chris Bao (sscg13):{' '}
            <Link href="https://tests.stockfishchess.org/nns?network_name=nn-61e7af4bb97d">nn-61e7af4bb97d</Link>.
          </li>
        </ul>
      </div>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Libraries</h2>
        <ul className="list-inside list-disc text-sm">
          {LIBRARIES.map((lib) => (
            <li key={lib.name}>
              <Link href={lib.href}>{lib.name}</Link>, {lib.licence}: {lib.use}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Data</h2>
        <ul className="list-inside list-disc space-y-1 text-sm">
          <li>
            Move statistics and evaluations: Lichess&apos;s{' '}
            <Link href="https://huggingface.co/datasets/Lichess/standard-chess-games">games</Link> and{' '}
            <Link href="https://huggingface.co/datasets/Lichess/chess-position-evaluations">evaluations</Link>{' '}
            datasets, CC0. Live evaluations from the{' '}
            <Link href="https://lichess.org/api#tag/Analysis">Lichess cloud evaluation API</Link>. Thanks to Lichess
            and its contributors.
          </li>
          <li>
            Opening names (ECO): <Link href="https://github.com/lichess-org/chess-openings">lichess-org/chess-openings</Link>
            , CC0, by the Lichess contributors.
          </li>
          <li>
            Opening explanations: excerpts from the Wikibooks book{' '}
            <Link href="https://en.wikibooks.org/wiki/Chess_Opening_Theory">Chess Opening Theory</Link> by its
            contributors, licensed <Link href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</Link>.
            Each page is fetched live from Wikibooks and shortened to its first sentences, shown with the page title,
            a link to the page, a link to its history (the authors) and the licence.
          </li>
        </ul>
      </div>
    </section>
  );
}
