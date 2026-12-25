import assert from 'node:assert/strict';
import test from 'node:test';
import '../games/spades/engine.js';

const spades = globalThis.SpadesEngine;
const card = (name) => 'CDHS'.indexOf(name[0]) * 13 + spades.RANKS.indexOf(name.slice(1));
const finished = (bids, taken) => ({ bids, taken });

test('a deal gives every card once, and the same seed gives the same cards', () => {
  const round = spades.deal(3, spades.randomFrom(5));
  assert.equal(new Set(round.hands.flat()).size, 52);
  assert.deepEqual(round.hands.map((hand) => hand.length), [13, 13, 13, 13]);
  assert.deepEqual(round, spades.deal(3, spades.randomFrom(5)));
  assert.equal(round.turn, 0, 'the player after the dealer starts');
});

test('players follow suit, and spades wait until they are broken', () => {
  const round = { ...spades.deal(), phase: 'play', turn: 0, bids: [1, 1, 1, 1], hands: [['HK', 'S2'], ['S3', 'D4'], ['H2'], ['HA']].map((hand) => hand.map(card)) };
  assert.deepEqual(spades.legal(round), [card('HK')]);
  assert.equal(spades.play(round, card('S2')), null);
  const second = spades.play(round, card('HK'));
  assert.deepEqual(spades.legal(second), [card('S3'), card('D4')], 'without hearts, every card is allowed');
  const third = spades.play(second, card('S3'));
  assert.ok(third.broken);
  const done = spades.play(spades.play(third, card('H2')), card('HA'));
  assert.equal(done.last.winner, 1, 'a spade beats the ace of hearts');
  assert.deepEqual([done.turn, done.taken], [1, [0, 1, 0, 0]]);
  assert.deepEqual(spades.legal({ ...round, hands: [[card('S2')], [], [], []] }), [card('S2')], 'a hand of spades may lead one');
});

test('the score counts bids, bags and nil', () => {
  const [us, them] = spades.score(finished([3, 4, 2, 3], [4, 3, 3, 3]));
  assert.deepEqual([us.points, us.bags, us.made], [52, 2, true]);
  assert.deepEqual([them.points, them.bags, them.made], [-70, 0, false]);
  assert.equal(spades.score(finished([0, 4, 4, 4], [0, 4, 5, 4]))[0].points, 141, 'a nil that worked');
  const failed = spades.score(finished([0, 4, 4, 4], [1, 4, 3, 5]))[0];
  assert.deepEqual([failed.points, failed.bags, failed.made], [-139, 1, false], 'the trick of a failed nil does not help the partner');
});

test('ten bags cost a hundred points, and the match ends at the target', () => {
  const before = [{ points: 200, bags: 9 }, { points: 100, bags: 0 }];
  const [us] = spades.addRound(before, finished([3, 4, 2, 3], [4, 3, 3, 3]));
  assert.deepEqual(us, { points: 152, bags: 1, penalty: 100 });
  assert.equal(spades.winner([{ points: 240 }, { points: 100 }], 250), null);
  assert.equal(spades.winner([{ points: 260 }, { points: 270 }], 250), 1);
  assert.equal(spades.winner([{ points: 40 }, { points: -260 }], 250), 0);
  assert.equal(spades.winner([{ points: 260 }, { points: 260 }], 250), null, 'a tie goes on');
});

test('computer players finish 300 matches with legal cards and sensible bids', () => {
  let rounds = 0;
  let made = 0;
  let [nils, nilsMade] = [0, 0];
  for (let seed = 1; seed <= 300; seed++) {
    const random = spades.randomFrom(seed);
    let totals = [{ points: 0, bags: 0 }, { points: 0, bags: 0 }];
    let dealer = 3;
    for (let count = 0; spades.winner(totals, 250) === null; count++) {
      assert.ok(count < 60, `match ${seed} ends`);
      let round = spades.deal(dealer, random);
      while (round.phase === 'bid') round = spades.bid(round, spades.chooseBid(round));
      while (round.phase === 'play') {
        round = spades.play(round, spades.chooseCard(round));
        assert.ok(round, 'a computer player only plays legal cards');
      }
      rounds++;
      made += spades.score(round).filter((side) => side.made).length;
      round.bids.forEach((value, seat) => {
        if (value === 0) {
          nils++;
          if (!round.taken[seat]) nilsMade++;
        }
      });
      totals = spades.addRound(totals, round);
      dealer = spades.next(dealer);
    }
  }
  console.log(`${(rounds / 300).toFixed(1)} rounds a match, ${Math.round((made / rounds) * 50)}% of bids made, ${Math.round((nilsMade / nils) * 100)}% of ${nils} nils made`);
  assert.ok(made / rounds / 2 > 0.55, 'most bids are made');
  assert.ok(nilsMade / nils > 0.5, 'most nils are made');
});
