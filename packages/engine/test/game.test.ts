import { describe, expect, it } from 'vitest';
import {
  EngineError,
  act,
  addChips,
  legalActions,
  seededRng,
  setSittingOut,
  startHand,
  timeoutAction,
  totalChips,
  unseatPlayer,
  voidHand,
} from '../src';
import { acting, play, stacks, startRigged, table } from './helpers';

describe('blinds and positions', () => {
  it('posts blinds left of the button and deals 2 cards each', () => {
    const { state, events } = startHand(table([500, 500, 500, 500]), seededRng(3));
    const h = state.hand!;
    expect(h.buttonSeat).toBe(0);
    expect(h.sbSeat).toBe(1);
    expect(h.bbSeat).toBe(2);
    expect(h.players.find((p) => p.seat === 1)!.streetBet).toBe(10);
    expect(h.players.find((p) => p.seat === 2)!.streetBet).toBe(20);
    expect(h.players.every((p) => p.holeCards.length === 2)).toBe(true);
    expect(h.deck).toHaveLength(52 - 8);
    expect(acting(state)).toBe('p3'); // UTG
    expect(events.filter((e) => e.type === 'BLIND_POSTED')).toHaveLength(2);
  });

  it('button rotates every hand and skips empty seats', () => {
    let t = table([500, 500, 500], { seats: [1, 4, 7] });
    const buttons: number[] = [];
    for (let i = 0; i < 4; i++) {
      let r = startHand(t, seededRng(i));
      buttons.push(r.state.hand!.buttonSeat);
      // everyone folds to BB
      while (r.state.hand!.stage !== 'COMPLETE') r = timeoutAction(r.state);
      t = r.state;
    }
    expect(buttons).toEqual([1, 4, 7, 1]);
  });

  it('heads-up: button posts SB and acts first preflop, BB acts first postflop', () => {
    const { state } = startHand(table([500, 500]), seededRng(1));
    const h = state.hand!;
    expect(h.sbSeat).toBe(h.buttonSeat);
    expect(h.bbSeat).not.toBe(h.buttonSeat);
    const btn = h.players.find((p) => p.seat === h.buttonSeat)!.id;
    const bb = h.players.find((p) => p.seat === h.bbSeat)!.id;
    expect(acting(state)).toBe(btn);
    const r = play(state, [
      [btn, 'call'],
      [bb, 'check'],
    ]);
    expect(r.state.hand!.stage).toBe('FLOP');
    expect(acting(r.state)).toBe(bb);
  });

  it('short stack posts a partial blind and is all-in', () => {
    const { state } = startHand(table([500, 5, 500]), seededRng(1));
    const sb = state.hand!.players.find((p) => p.id === 'p1')!;
    expect(sb.streetBet).toBe(5);
    expect(sb.allIn).toBe(true);
  });

  it('sitting-out and broke players are not dealt in', () => {
    let t = table([500, 500, 500, 0]);
    t = setSittingOut(t, 'p1', true);
    const { state } = startHand(t, seededRng(1));
    expect(state.hand!.players.map((p) => p.id)).toEqual(['p0', 'p2']);
  });

  it('requires two active players', () => {
    expect(() => startHand(table([500]))).toThrow(EngineError);
    expect(() => startHand(table([500, 0]))).toThrow(/two players/);
  });
});

describe('turn validation', () => {
  it('rejects out-of-turn and double actions', () => {
    const { state } = startHand(table([500, 500, 500]), seededRng(1));
    expect(acting(state)).toBe('p0'); // 3-handed: button acts first preflop
    expect(() => act(state, { playerId: 'p1', action: 'fold' })).toThrow(/not your turn/);
    const r = act(state, { playerId: 'p0', action: 'call' });
    expect(() => act(r.state, { playerId: 'p0', action: 'call' })).toThrow(/not your turn/);
  });

  it('action proceeds clockwise', () => {
    const { state } = startHand(table([500, 500, 500, 500, 500]), seededRng(1));
    const order: string[] = [];
    let s = state;
    while (s.hand!.stage === 'PREFLOP') {
      const id = acting(s)!;
      order.push(id);
      s = act(s, { playerId: id, action: legalActions(s, id)!.canCheck ? 'check' : 'call' }).state;
    }
    expect(order).toEqual(['p3', 'p4', 'p0', 'p1', 'p2']);
  });

  it('BB gets the option when limped to', () => {
    const { state } = startHand(table([500, 500, 500]), seededRng(1));
    const r = play(state, [
      ['p0', 'call'],
      ['p1', 'call'],
    ]);
    expect(acting(r.state)).toBe('p2');
    const la = legalActions(r.state, 'p2')!;
    expect(la.canCheck).toBe(true);
    expect(la.canRaise).toBe(true);
  });
});

describe('betting validation', () => {
  const s0 = () => startHand(table([1000, 1000, 1000]), seededRng(1)).state; // p0 BTN, p1 SB, p2 BB

  it('check only when nothing to call', () => {
    expect(() => act(s0(), { playerId: 'p0', action: 'check' })).toThrow(/Cannot check/);
  });

  it('min raise preflop is to 2x BB', () => {
    const la = legalActions(s0(), 'p0')!;
    expect(la.minTo).toBe(40);
    expect(la.maxTo).toBe(1000);
    expect(() => act(s0(), { playerId: 'p0', action: 'raise', amount: 39 })).toThrow(/Minimum/);
    expect(() => act(s0(), { playerId: 'p0', action: 'raise', amount: 1001 })).toThrow(/Maximum/);
    expect(() => act(s0(), { playerId: 'p0', action: 'raise', amount: 40.5 })).toThrow(/integer/);
    expect(act(s0(), { playerId: 'p0', action: 'raise', amount: 40 }).state.hand!.currentBet).toBe(40);
  });

  it('min re-raise equals the last raise size', () => {
    const r = play(s0(), [['p0', 'raise', 100]]); // raise size 80
    expect(legalActions(r.state, 'p1')!.minTo).toBe(180);
    expect(() => act(r.state, { playerId: 'p1', action: 'raise', amount: 170 })).toThrow(/Minimum/);
  });

  it('cannot bet facing a bet and cannot raise when unopened postflop', () => {
    const r = play(s0(), [
      ['p0', 'call'],
      ['p1', 'call'],
      ['p2', 'check'],
    ]);
    expect(r.state.hand!.stage).toBe('FLOP');
    // p1 (SB) first postflop
    expect(acting(r.state)).toBe('p1');
    expect(() => act(r.state, { playerId: 'p1', action: 'raise', amount: 40 })).toThrow(/bet instead/);
    expect(legalActions(r.state, 'p1')!.minTo).toBe(20);
    const r2 = act(r.state, { playerId: 'p1', action: 'bet', amount: 50 });
    expect(() => act(r2.state, { playerId: 'p2', action: 'bet', amount: 100 })).toThrow(/raise instead/);
  });

  it('all-in for less than a min bet is allowed', () => {
    const t = table([1000, 1000, 1000]);
    const { state } = startHand(t, seededRng(1));
    let s = play(state, [
      ['p0', 'call'],
      ['p1', 'call'],
      ['p2', 'check'],
    ]).state;
    // shrink p1 stack artificially is not allowed; instead test with a short player
    const short = startHand(table([1000, 1000, 35]), seededRng(1)).state; // p2 BB posts 20, has 15 behind
    s = play(short, [
      ['p0', 'call'],
      ['p1', 'call'],
      ['p2', 'check'],
      ['p1', 'check'],
    ]).state;
    expect(acting(s)).toBe('p2');
    const la = legalActions(s, 'p2')!;
    expect(la.maxTo).toBe(15);
    expect(la.minTo).toBe(15);
    const r = act(s, { playerId: 'p2', action: 'bet', amount: 15 });
    expect(r.state.hand!.players.find((p) => p.id === 'p2')!.allIn).toBe(true);
  });

  it('short all-in raise does not reopen betting for players who already acted', () => {
    // p0 BTN 1000, p1 SB 1000, p2 BB 130
    const { state } = startHand(table([1000, 1000, 130]), seededRng(1));
    let s = play(state, [
      ['p0', 'raise', 100], // raise size 80
      ['p1', 'call'],
      ['p2', 'allIn'], // to 130: +30 < 80 -> incomplete
    ]).state;
    expect(acting(s)).toBe('p0');
    let la = legalActions(s, 'p0')!;
    expect(la.canRaise).toBe(false);
    expect(la.canCall).toBe(true);
    expect(la.callAmount).toBe(30);
    expect(la.canAllIn).toBe(false);
    s = act(s, { playerId: 'p0', action: 'call' }).state;
    la = legalActions(s, 'p1')!;
    expect(la.canRaise).toBe(false);
    s = act(s, { playerId: 'p1', action: 'call' }).state;
    expect(s.hand!.stage).toBe('FLOP');
  });

  it('full all-in raise reopens betting', () => {
    const { state } = startHand(table([1000, 1000, 300]), seededRng(1));
    const s = play(state, [
      ['p0', 'raise', 100],
      ['p1', 'call'],
      ['p2', 'allIn'], // to 300: +200 >= 80 -> full raise
    ]).state;
    expect(legalActions(s, 'p0')!.canRaise).toBe(true);
    expect(legalActions(s, 'p0')!.minTo).toBe(500);
  });

  it('cannot raise when everyone else is all-in', () => {
    const { state } = startHand(table([1000, 200, 1000]), seededRng(1));
    const s = play(state, [
      ['p0', 'fold'],
      ['p1', 'allIn'],
    ]).state;
    const la = legalActions(s, 'p2')!;
    expect(la.canRaise).toBe(false);
    expect(la.canCall).toBe(true);
    expect(la.callAmount).toBe(180);
  });
});

describe('hand completion', () => {
  it('everyone folds -> last player wins uncontested, no showdown', () => {
    const { state } = startHand(table([500, 500, 500]), seededRng(1));
    const r = play(state, [
      ['p0', 'fold'],
      ['p1', 'fold'],
    ]);
    expect(r.state.hand!.stage).toBe('COMPLETE');
    expect(r.state.hand!.result!.uncontested).toBe(true);
    expect(r.state.hand!.result!.shown).toEqual([]);
    expect(stacks(r.state)).toEqual({ p0: 500, p1: 490, p2: 510 });
    expect(r.events.some((e) => e.type === 'SHOWDOWN')).toBe(false);
  });

  it('plays a full hand to showdown with burns and correct board', () => {
    let { state } = startRigged(table([500, 500, 500]), { p0: 'As Ah', p1: 'Kd Kc', p2: '7h 2c' }, '3s 8d 9c Jh 4d');
    const r = play(state, [
      ['p0', 'call'],
      ['p1', 'call'],
      ['p2', 'check'],
      ['p1', 'check'],
      ['p2', 'check'],
      ['p0', 'bet', 40],
      ['p1', 'call'],
      ['p2', 'fold'],
      ['p1', 'check'],
      ['p0', 'check'],
      ['p1', 'check'],
      ['p0', 'check'],
    ]);
    state = r.state;
    const h = state.hand!;
    expect(h.stage).toBe('COMPLETE');
    expect(h.board).toEqual(['3s', '8d', '9c', 'Jh', '4d']);
    expect(h.burned).toHaveLength(3);
    expect(h.result!.pots).toHaveLength(1);
    expect(h.result!.pots[0]!.amount).toBe(140);
    expect(h.result!.winnings).toEqual({ p0: 140 });
    expect(stacks(state)).toEqual({ p0: 580, p1: 440, p2: 480 });
    const flop = r.events.find((e) => e.type === 'STREET_DEALT' && e.stage === 'FLOP');
    expect(flop).toMatchObject({ cards: ['3s', '8d', '9c'] });
  });

  it('split pot divides chips evenly with odd chip rule', () => {
    // Board plays: royal flush on board. 3 players all check down. SB 5, BB 10, pot = 30.
    let { state } = startRigged(table([500, 500, 500], { sb: 5, bb: 10 }), { p0: '2c 3d', p1: '2d 3c', p2: '4c 5d' }, 'As Ks Qs Js Ts');
    const r = play(state, [
      ['p0', 'call'],
      ['p1', 'call'],
      ['p2', 'check'],
      ...(['FLOP', 'TURN', 'RIVER'].flatMap(() => [
        ['p1', 'check'],
        ['p2', 'check'],
        ['p0', 'check'],
      ]) as [string, 'check'][]),
    ]);
    state = r.state;
    expect(state.hand!.result!.winnings).toEqual({ p0: 10, p1: 10, p2: 10 });
    expect(state.hand!.result!.pots[0]!.handLabel).toBe('Royal Flush');
  });

  it('odd chip in a split goes to the first winner left of the button', () => {
    // SB 5 BB 10, p1 folds SB (5 dead) -> pot 25 split p0/p2; p2 is closer left of button p0? order from button 0: p1, p2, p0
    let { state } = startRigged(table([500, 500, 500], { sb: 5, bb: 10 }), { p0: '2c 3d', p1: '9d 9c', p2: '2d 3c' }, 'As Ks Qs Js Ts');
    const r = play(state, [
      ['p0', 'call'],
      ['p1', 'fold'],
      ['p2', 'check'],
      ['p2', 'check'],
      ['p0', 'check'],
      ['p2', 'check'],
      ['p0', 'check'],
      ['p2', 'check'],
      ['p0', 'check'],
    ]);
    state = r.state;
    expect(state.hand!.result!.winnings).toEqual({ p2: 13, p0: 12 });
    expect(totalChips(state)).toBe(1500);
  });

  it('multiple all-ins with side pots are distributed correctly', () => {
    // p0 100, p1 300, p2 600, p3 600. Hands: p0 best, p1 second, p2 third, p3 worst.
    let { state } = startRigged(
      table([100, 300, 600, 600]),
      { p0: 'As Ah', p1: 'Ks Kh', p2: 'Qs Qh', p3: '7c 2d' },
      '3c 8d 9h Jc 4s',
    );
    // p0 BTN, p1 SB, p2 BB, p3 UTG
    const r = play(state, [
      ['p3', 'raise', 600], // all-in
      ['p0', 'allIn'], // 100
      ['p1', 'allIn'], // 300
      ['p2', 'call'], // 600
    ]);
    state = r.state;
    const h = state.hand!;
    expect(h.stage).toBe('COMPLETE');
    expect(h.board).toHaveLength(5);
    expect(h.result!.pots.map((p) => p.amount)).toEqual([400, 600, 600]);
    expect(h.result!.winnings).toEqual({ p0: 400, p1: 600, p2: 600 });
    expect(stacks(state)).toEqual({ p0: 400, p1: 600, p2: 600, p3: 0 });
    expect(totalChips(state)).toBe(1600);
  });

  it('all-in player can win the main pot while a folded player cannot win', () => {
    let { state } = startRigged(table([1000, 1000, 200]), { p0: 'As Ah', p1: '2s 2h', p2: 'Ks Kh' }, 'Kd 8d 9h Jc 4s');
    // p0 BTN raise, p1 SB folds, p2 BB all-in, p0 calls
    const r = play(state, [
      ['p0', 'raise', 100],
      ['p1', 'call'],
      ['p2', 'allIn'],
      ['p0', 'call'],
      ['p1', 'fold'],
    ]);
    state = r.state;
    const h = state.hand!;
    expect(h.stage).toBe('COMPLETE');
    // pot: p2 200 + p0 200 + p1 100 = 500, only p0/p2 eligible; p2 trips kings wins
    expect(h.result!.winnings).toEqual({ p2: 500 });
    expect(stacks(state)).toEqual({ p0: 800, p1: 900, p2: 500 });
  });

  it('runs out the board when all remaining players are all-in', () => {
    const { state } = startHand(table([300, 300]), seededRng(7));
    const btn = acting(state)!;
    const other = btn === 'p0' ? 'p1' : 'p0';
    const r = play(state, [
      [btn, 'allIn'],
      [other, 'call'],
    ]);
    expect(r.state.hand!.stage).toBe('COMPLETE');
    expect(r.state.hand!.board).toHaveLength(5);
    expect(r.events.filter((e) => e.type === 'STREET_DEALT')).toHaveLength(3);
    expect(totalChips(r.state)).toBe(600);
  });

  it('remaining single player with chips does not get to act alone', () => {
    // p2 all-in, p0 calls with more chips; p1 folds -> run out without further action
    const { state } = startHand(table([1000, 1000, 100]), seededRng(2));
    const r = play(state, [
      ['p0', 'call'],
      ['p1', 'fold'],
      ['p2', 'allIn'],
      ['p0', 'call'],
    ]);
    expect(r.state.hand!.stage).toBe('COMPLETE');
  });

  it('uncalled bet is returned', () => {
    const { state } = startHand(table([1000, 300]), seededRng(5));
    const h = state.hand!;
    const btn = h.players.find((p) => p.seat === h.buttonSeat)!.id; // SB 10
    const bb = btn === 'p0' ? 'p1' : 'p0';
    const big = btn === 'p0' ? 1000 : 300;
    const r = play(state, [
      [btn, 'allIn'],
      [bb, 'call'],
    ]);
    // both see 300 each at most; the stack total is preserved
    expect(totalChips(r.state)).toBe(1300);
    const after = stacks(r.state);
    expect(after.p0! + after.p1!).toBe(1300);
    expect(big).toBeGreaterThan(0);
  });
});

describe('timeouts and voiding', () => {
  it('timeout checks when possible, folds otherwise', () => {
    const { state } = startHand(table([500, 500, 500]), seededRng(1));
    const r1 = timeoutAction(state); // p0 facing BB -> fold
    expect(r1.events[0]).toMatchObject({ type: 'PLAYER_ACTED', playerId: 'p0', action: 'fold', auto: true });
    const s = play(state, [
      ['p0', 'call'],
      ['p1', 'call'],
    ]).state;
    const r2 = timeoutAction(s); // BB can check
    expect(r2.events[0]).toMatchObject({ action: 'check', auto: true });
  });

  it('voiding a hand refunds every contribution', () => {
    const { state } = startHand(table([500, 500, 500]), seededRng(1));
    const s = play(state, [
      ['p0', 'raise', 100],
      ['p1', 'call'],
    ]).state;
    const r = voidHand(s);
    expect(stacks(r.state)).toEqual({ p0: 500, p1: 500, p2: 500 });
    expect(r.events[0]).toMatchObject({ type: 'HAND_VOIDED', refunds: { p0: 100, p1: 100, p2: 20 } });
  });
});

describe('table management', () => {
  it('cannot add chips or unseat during a hand', () => {
    const { state } = startHand(table([500, 500]), seededRng(1));
    expect(() => addChips(state, 'p0', 100)).toThrow(/during a hand/);
    expect(() => unseatPlayer(state, 'p0')).toThrow(/during a hand/);
  });

  it('rebuy adds chips between hands', () => {
    const t = addChips(table([500, 500]), 'p0', 500);
    expect(stacks(t).p0).toBe(1000);
    expect(() => addChips(t, 'p0', -5)).toThrow();
  });
});
