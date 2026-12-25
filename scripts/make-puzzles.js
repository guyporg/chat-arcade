// Makes games/chess/puzzles.js: positions from games between weak players, where Stockfish sees one clearly best move.
// Run it with: node scripts/make-puzzles.js 60 5 (how many to have, and how many minutes to look). It adds to the file.
import { writeFileSync } from 'node:fs';
import { analyse, choose, stop } from '../games/chess/server/stockfish.js';
import '../games/chess/insight.js';

const engine = globalThis.ChessEngine;
const { isMate, material } = globalThis.ChessInsight;
const wanted = Number(process.argv[2] ?? 60);
const found = new Map((await import('../games/chess/puzzles.js').then(() => globalThis.ChessPuzzles, () => [])).map((puzzle) => [puzzle.fen, puzzle]));
const MATE = 100000;

/** The winning line, as long as every move of the solver is clearly the only good one. */
async function lineFrom(position) {
  const line = [];
  const sign = position.turn === 'w' ? 1 : -1;
  let now = position;
  let theme = '';
  for (let step = 0; step < 3; step++) {
    const { lines } = await analyse(now);
    if (!lines[1]) break;
    const [best, second] = [lines[0].score * sign, lines[1].score * sign];
    const mate = isMate(best) && best > 0;
    if (mate ? isMate(second) && second > 0 : best < 180 || best - second < 200 || second > 400) break;
    if (!step) theme = mate ? `Mate in ${Math.ceil((MATE - best) / 2) || 1}` : 'Win material';
    line.push(lines[0].move);
    now = engine.apply(now, engine.legalMoves(now).find((move) => engine.uci(move) === lines[0].move));
    if (!engine.legalMoves(now).length) return { line, theme, done: true };
    const reply = await analyse(now);
    if (!reply.lines[0]) break;
    line.push(reply.lines[0].move);
    now = engine.apply(now, engine.legalMoves(now).find((move) => engine.uci(move) === reply.lines[0].move));
  }
  if (line.length % 2 === 0) line.pop(); // end with a move of the solver
  if (!line.length) return null;
  // Mates must be played to the end. Other puzzles must win something that stays won.
  if (theme.startsWith('Mate')) return null;
  const gain = (material(now.board).lead - material(position.board).lead) * sign;
  return gain >= 2 ? { line, theme } : null;
}

const end = Date.now() + Number(process.argv[3] ?? 5) * 60000;
while (found.size < wanted && Date.now() < end) {
  const moves = [];
  for (let ply = 0; ply < 70; ply++) {
    const { position, result } = engine.replay(moves);
    if (result) break;
    const analysed = await analyse(position);
    if (ply > 7) {
      const fen = engine.toFen(position);
      const { lines } = analysed;
      const sign = position.turn === 'w' ? 1 : -1;
      const obvious = lines[0] && position.board[engine.legalMoves(position).find((move) => engine.uci(move) === lines[0].move).to];
      if (lines[1] && (lines[0].score - lines[1].score) * sign > 250) {
        const puzzle = await lineFrom(position);
        // A single capture is too easy, and mates are always welcome.
        const easy = puzzle?.theme === 'Win material' && puzzle.line.length === 1 && obvious;
        if (puzzle && !easy) {
          const same = [...found.values()].filter((other) => other.theme === puzzle.theme).length;
          if (same < wanted * 0.35) {
            found.set(fen, { fen, line: puzzle.line, theme: puzzle.theme });
            console.log(found.size, puzzle.theme, fen, puzzle.line.join(' '));
          }
          break; // one from each game, for variety
        }
      }
    }
    const near = analysed?.lines.filter(({ score }) => Math.abs(score - analysed.score) < 200) ?? [];
    moves.push(near.length && Math.random() < 0.75 ? near[Math.floor(Math.random() * near.length)].move : await choose(position, 1));
  }
}
stop();
const order = (theme) => (theme === 'Mate in 1' ? 0 : theme === 'Win material' ? 1 : 2);
const list = [...found.values()].sort((a, b) => order(a.theme) - order(b.theme) || a.line.length - b.line.length);
writeFileSync(
  new URL('../games/chess/puzzles.js', import.meta.url),
  `// Made by scripts/make-puzzles.js, and checked with Stockfish. Each line starts and ends with a move of the solver.\nglobalThis.ChessPuzzles = ${JSON.stringify(list, null, 1).replace(/"([a-z]+)":/g, '$1:').replaceAll("'", '’').replaceAll('"', "'")};\n`,
);
