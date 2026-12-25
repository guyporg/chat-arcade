import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../games/chess/engine.js';
import '../games/chess/spoken.js';

const engine = globalThis.ChessEngine;
const { parse, say, wish } = globalThis.ChessSpoken;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CASTLE = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
const KNIGHTS = '4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1';
const PROMOTE = '3r3k/4P3/8/8/8/8/8/K7 w - - 0 1';
const TAKE = '4k3/8/8/3p1p2/4P3/8/8/3QK3 w - - 0 1';

for (const [fen, words, move] of [
  [START, 'knight to f3', 'g1f3'], [START, 'Night F3.', 'g1f3'], [START, 'horse f 3', 'g1f3'], [START, 'nf3', 'g1f3'],
  [START, 'e4', 'e2e4'], [START, 'E for', 'e2e4'], [START, 'pawn to e four', 'e2e4'], [START, 'E2 to E4', 'e2e4'], [START, 'e2e4', 'e2e4'],
  [START, 'see four', 'c2c4'], [START, 'before', 'b2b4'], [START, 'echo four', 'e2e4'], [START, 'a4', 'a2a4'], [START, 'knight see three', 'b1c3'],
  [CASTLE, 'castle king side', 'e1g1'], [CASTLE, 'castle long', 'e1c1'], [CASTLE, "castle queen's side", 'e1c1'],
  [KNIGHTS, 'knight b to d2', 'b1d2'], [KNIGHTS, 'knight f d2', 'f3d2'],
  [PROMOTE, 'e8', 'e7e8q'], [PROMOTE, 'pawn e8 knight', 'e7e8n'], [PROMOTE, 'pawn takes rook', 'e7d8q'], [PROMOTE, 'e takes d8 promote to rook', 'e7d8r'],
  [TAKE, 'queen takes pawn', 'd1d5'], [TAKE, 'e takes f5', 'e4f5'], [TAKE, 'pawn takes d5', 'e4d5'],
]) test(`hears "${words}"`, () => {
  const found = parse(engine.fromFen(fen), words);
  assert.ok(found?.move, JSON.stringify(found));
  assert.equal(engine.uci(found.move), move);
});

test('asks when more than one move fits, and refuses one that is not legal', () => {
  assert.deepEqual(parse(engine.fromFen(KNIGHTS), 'knight d2').choices.sort(), ['Knight B to D 2', 'Knight F to D 2']);
  assert.equal(parse(engine.fromFen(CASTLE), 'castle').choices.length, 2);
  assert.equal(parse(engine.fromFen(TAKE), 'pawn takes').choices.length, 2);
  assert.deepEqual(parse(engine.fromFen(START), 'queen to h5'), { impossible: true });
});

test('leaves questions and small talk to the chat', () => {
  for (const words of ['should I play knight f3', 'why e4?', 'is knight f3 good', 'hello', 'good luck to you', 'that was a nice move', 'I like your queen', "don't play e4", 'I saw a film about a queen who takes a pawn', 'maybe e4', 'dinner is at e four']) {
    assert.equal(parse(engine.fromFen(START), words), null, words);
  }
});

test('says written moves', () => {
  for (const [san, words] of [['Nf3', 'Knight F 3'], ['exd5', 'E takes D 5'], ['Nbd2', 'Knight B to D 2'], ['R1xa3+', 'Rook 1 takes A 3, check'], ['O-O-O', 'Castles queen side'], ['e8=Q#', 'E 8 becomes a queen, checkmate'], ['e4', 'E 4']]) assert.equal(say(san), words);
});

test('hears wishes that the board fulfils itself', () => {
  assert.deepEqual(wish('Take that back.'), { undo: true });
  assert.deepEqual(wish('play the second one'), { idea: 1 });
  assert.deepEqual(wish('Do it'), { idea: 0 });
  assert.deepEqual(wish('new game'), { new_game: true });
  for (const words of ['one moment', 'take', 'what is the first idea', 'e4']) assert.equal(wish(words), null, words);
});
