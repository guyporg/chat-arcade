// Talks to Stockfish, which runs as a program of its own next to the server. It is GPL-3.0 software from npm, and none
// of its code is in this repository. If it cannot start or stops answering, the small engine in bot.js takes over.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import '../engine.js';
import '../bot.js';
import '../brain.js';

const engine = globalThis.ChessEngine;
const small = globalThis.ChessBrain;
const NODES = 16000; // enough to see tactics, and quick on a small server
const TIMEOUT = 6000;
const MATE = 100000;

let child = null;
let onLine = null;
let failures = 0;
let queue = Promise.resolve();

function start() {
  const path = createRequire(import.meta.url)('stockfish').findEngine('lite-single');
  const started = spawn(process.execPath, [path], { stdio: ['pipe', 'pipe', 'ignore'] });
  let rest = '';
  started.stdout.on('data', (data) => {
    const lines = (rest + data).split('\n');
    rest = lines.pop();
    for (const line of lines) onLine?.(line.trim());
  });
  started.stdin.on('error', () => {});
  started.on('error', () => { if (child === started) child = null; });
  started.on('exit', () => { if (child === started) child = null; });
  started.unref(); // it never keeps the server alive
  for (const stream of [started.stdout, started.stdin]) stream.unref?.();
  started.stdin.write('uci\nsetoption name Hash value 16\n');
  return started;
}

/** Sends commands, and resolves to the lines up to the best move. */
function ask(commands) {
  const answer = queue.then(() => new Promise((resolve, reject) => {
    child ??= start();
    const mine = child;
    const lines = [];
    const timer = setTimeout(() => finish(new Error('Stockfish did not answer')), TIMEOUT);
    const gone = () => finish(new Error('Stockfish stopped'));
    mine.once('exit', gone);
    function finish(error) {
      clearTimeout(timer);
      mine.off('exit', gone);
      onLine = null;
      if (!error) return resolve(lines);
      mine.kill();
      if (child === mine) child = null;
      reject(error);
    }
    onLine = (line) => {
      lines.push(line);
      if (line.startsWith('bestmove')) finish();
    };
    mine.stdin.write(`${commands.join('\n')}\n`);
  }));
  queue = answer.catch(() => {});
  return answer;
}

/** Runs Stockfish, or the small engine when it fails. After three failures in a row it stops trying. */
async function withFallback(run, fallback) {
  if (failures < 3) {
    try {
      const result = await run();
      failures = 0;
      return result;
    } catch (error) {
      failures++;
      console.error(error.message);
    }
  }
  return fallback();
}

/** What the engine thinks: { score, lines: [{ move, score, line }], name }, with scores for White. */
export const analyse = (position) => withFallback(async () => {
  const found = [];
  const lines = await ask(['setoption name UCI_LimitStrength value false', 'setoption name MultiPV value 3', `position fen ${engine.toFen(position)}`, `go nodes ${NODES}`]);
  const sign = position.turn === 'w' ? 1 : -1;
  for (const line of lines) {
    const match = / multipv (\d+) score (cp|mate) (-?\d+).* pv (.+)$/.exec(line);
    if (!match) continue;
    const value = Number(match[3]);
    const score = match[2] === 'cp' ? value : value > 0 ? MATE - (2 * value - 1) : -MATE - 2 * value;
    found[Number(match[1]) - 1] = { move: match[4].split(' ')[0], score: score * sign, line: match[4].split(' ').slice(0, 6) };
  }
  if (!found[0]) throw new Error('Stockfish found nothing');
  return { score: found[0].score, lines: found.filter(Boolean), name: 'Stockfish 19' };
}, () => small.analyse(position));

const ELO = { 3: 1400, 4: 1800, 5: 2300 };

/** Chooses a move for a level from 1 to 6. The lowest two are the small engine, because Stockfish cannot play that weakly. */
export const choose = (position, level) => {
  if (level < 3) return small.choose(position, level);
  return withFallback(async () => {
    const strength = ELO[level] ? [`setoption name UCI_Elo value ${ELO[level]}`] : [];
    const lines = await ask([`setoption name UCI_LimitStrength value ${!!ELO[level]}`, ...strength, 'setoption name MultiPV value 1', `position fen ${engine.toFen(position)}`, `go nodes ${NODES}`]);
    return lines.at(-1).split(' ')[1];
  }, () => small.choose(position, level));
};

export const stop = () => child?.kill();
