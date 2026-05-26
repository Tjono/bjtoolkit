// bjtoolkit — single-file blackjack engine + game state machine in vanilla JS.
// Ported from the Python package. Cards are integer ranks 1..10
// (1 = A; 10 covers 10/J/Q/K).

// =========================================================================
// Rules
// =========================================================================

class Rules {
  constructor(opts = {}) {
    this.num_decks            = opts.num_decks            ?? 6;
    this.dealer_hits_soft_17  = opts.dealer_hits_soft_17  ?? false;
    this.blackjack_payout     = opts.blackjack_payout     ?? 1.5;
    this.double_any_two       = opts.double_any_two       ?? true;
    this.double_after_split   = opts.double_after_split   ?? true;
    this.max_split_hands      = opts.max_split_hands      ?? 4;
    this.resplit_aces         = opts.resplit_aces         ?? false;
    this.late_surrender       = opts.late_surrender       ?? false;
    this.penetration          = opts.penetration          ?? 0.75;
  }
  describe() {
    return [
      `${this.num_decks}D`,
      this.dealer_hits_soft_17 ? "H17" : "S17",
      this.double_after_split ? "DAS" : "noDAS",
      this.double_any_two ? "D2" : "D9-11",
      this.late_surrender ? "LS" : "noLS",
      `BJ ${this.blackjack_payout}:1`,
    ].join(" / ");
  }
}

// =========================================================================
// Cards
// =========================================================================

function buildSingleDeck() {
  const deck = [];
  for (let r = 1; r <= 9; r++) for (let i = 0; i < 4; i++) deck.push(r);
  for (let i = 0; i < 16; i++) deck.push(10);
  return deck;
}

function handTotal(cards) {
  let total = 0;
  let hasAce = false;
  for (const c of cards) { total += c; if (c === 1) hasAce = true; }
  if (hasAce && total + 10 <= 21) return [total + 10, true];
  return [total, false];
}

function isBlackjack(cards) {
  if (cards.length !== 2) return false;
  const [total] = handTotal(cards);
  return total === 21;
}

// Mulberry32 PRNG — small, fast, seedable. JS Math.random isn't seedable.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Shoe {
  constructor(rules, seed) {
    this.rules = rules;
    this.rand = seed != null ? mulberry32(seed) : Math.random;
    this.shoeSize = 52 * rules.num_decks;
    this.cut = Math.floor(this.shoeSize * (1.0 - rules.penetration));
    this.cards = [];
    this.shuffle();
  }
  shuffle() {
    this.cards = [];
    for (let d = 0; d < this.rules.num_decks; d++) {
      this.cards.push(...buildSingleDeck());
    }
    // Fisher-Yates
    for (let i = this.cards.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
    }
  }
  draw() {
    if (!this.cards.length) this.shuffle();
    return this.cards.pop();
  }
  needsShuffle() { return this.cards.length <= this.cut; }
  decksRemaining() { return this.cards.length / 52.0; }
}

// =========================================================================
// Strategy (basic strategy 6D/S17/DAS + optional surrender)
// =========================================================================

function pairAction(rank, up) {
  if (rank === 1) return "P";
  if (rank === 10) return "S";
  if (rank === 9) return [2, 3, 4, 5, 6, 8, 9].includes(up) ? "P" : "S";
  if (rank === 8) return "P";
  if (rank === 7) return [2, 3, 4, 5, 6, 7].includes(up) ? "P" : "H";
  if (rank === 6) return [2, 3, 4, 5, 6].includes(up) ? "P" : "H";
  if (rank === 5) return hardAction(10, up);
  if (rank === 4) return [5, 6].includes(up) ? "P" : "H";
  if (rank === 2 || rank === 3) return [2, 3, 4, 5, 6, 7].includes(up) ? "P" : "H";
  return "H";
}

function softAction(total, up) {
  if (total >= 20) return "S";
  if (total === 19) return "S";
  if (total === 18) {
    if ([2, 7, 8].includes(up)) return "S";
    if ([3, 4, 5, 6].includes(up)) return "Ds";
    return "H";
  }
  if (total === 17) return [3, 4, 5, 6].includes(up) ? "D" : "H";
  if (total === 15 || total === 16) return [4, 5, 6].includes(up) ? "D" : "H";
  if (total === 13 || total === 14) return [5, 6].includes(up) ? "D" : "H";
  return "H";
}

function hardAction(total, up) {
  if (total >= 17) return "S";
  if (total === 16) return [2, 3, 4, 5, 6].includes(up) ? "S" : "H";
  if (total === 15) return [2, 3, 4, 5, 6].includes(up) ? "S" : "H";
  if (total === 13 || total === 14) return [2, 3, 4, 5, 6].includes(up) ? "S" : "H";
  if (total === 12) return [4, 5, 6].includes(up) ? "S" : "H";
  if (total === 11) return [2, 3, 4, 5, 6, 7, 8, 9, 10].includes(up) ? "D" : "H";
  if (total === 10) return [2, 3, 4, 5, 6, 7, 8, 9].includes(up) ? "D" : "H";
  if (total === 9)  return [3, 4, 5, 6].includes(up) ? "D" : "H";
  return "H";
}

function surrenderAction(total, up) {
  if (total === 16 && [9, 10, 1].includes(up)) return true;
  if (total === 15 && up === 10) return true;
  return false;
}

function resolveCode(code, cards, rules, canDouble) {
  const [tot] = handTotal(cards);
  const doubleOk = canDouble && cards.length === 2 &&
    (rules.double_any_two || [9, 10, 11].includes(tot));
  if (code === "D")  return doubleOk ? "double" : "hit";
  if (code === "Ds") return doubleOk ? "double" : "stand";
  if (code === "H")  return "hit";
  if (code === "S")  return "stand";
  if (code === "P")  return "split";
  return "hit";
}

function bestAction(cards, up, rules, { canDouble, canSplit, canSurrender }) {
  const [total, soft] = handTotal(cards);
  if (canSurrender && rules.late_surrender && cards.length === 2) {
    const isPair = cards[0] === cards[1];
    if (!(isPair && cards[0] === 8) && surrenderAction(total, up)) return "surrender";
  }
  if (canSplit && cards.length === 2 && cards[0] === cards[1]) {
    const code = pairAction(cards[0], up);
    if (code === "P") return "split";
    return resolveCode(code, cards, rules, canDouble);
  }
  const code = soft ? softAction(total, up) : hardAction(total, up);
  return resolveCode(code, cards, rules, canDouble);
}

function actionLabel(a) {
  return ({ hit: "HIT", stand: "STAND", double: "DOUBLE",
           split: "SPLIT", surrender: "SURRENDER" })[a];
}

// =========================================================================
// Counting systems
// =========================================================================

const HI_LO = {
  name: "Hi-Lo",
  tags: { 1: -1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 0, 8: 0, 9: 0, 10: -1 },
  balanced: true, level: 1,
};
const KO = {
  name: "KO",
  tags: { 1: -1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 0, 9: 0, 10: -1 },
  balanced: false, level: 1,
};
const OMEGA_II = {
  name: "Omega II",
  tags: { 1: 0, 2: 1, 3: 1, 4: 2, 5: 2, 6: 2, 7: 1, 8: 0, 9: -1, 10: -2 },
  balanced: true, level: 2,
};
const ALL_SYSTEMS = [HI_LO, KO, OMEGA_II];

function ircFor(sys, numDecks) {
  return sys.balanced ? 0 : (4 - 4 * numDecks);
}

class Counter {
  constructor(sys, numDecks) {
    this.system = sys;
    this.numDecks = numDecks;
    this.reset();
  }
  reset() { this.running = ircFor(this.system, this.numDecks); }
  update(card) { this.running += this.system.tags[card]; }
}

function betFromSignal(signal,
                      spread = [[1, 1], [2, 2], [3, 4], [4, 8]]) {
  let units = 1.0;
  for (const [thr, u] of spread) if (signal >= thr) units = u;
  if (signal >= spread[spread.length - 1][0] + 1) units = 12.0;
  return units;
}

// =========================================================================
// Game state machine
// =========================================================================

class Hand {
  constructor({ cards = [], bet = 0, fromSplit = false, splitAce = false } = {}) {
    this.cards = cards.slice();
    this.bet = bet;
    this.status = "pending";
    this.fromSplit = fromSplit;
    this.splitAce = splitAce;
    this.outcome = "";
    this.payout = 0;
  }
}

class Game {
  constructor(rules, { bankroll = 1000, seed = null } = {}) {
    this.rules = rules;
    this.shoe = new Shoe(rules, seed);
    this.counters = {};
    for (const s of ALL_SYSTEMS) this.counters[s.name] = new Counter(s, rules.num_decks);
    this.bankroll = bankroll;
    this.startingBankroll = bankroll;
    this.phase = "betting";
    this.hands = [];
    this.active = 0;
    this.dealer = [];
    this.dealerRevealed = false;
    this.lastBet = 10;
    this.lastNet = 0;
    this.round = 0;
    this.message = "Place your bet.";
    this.history = [];
    this.justShuffled = false;
  }

  _count(c) { for (const k in this.counters) this.counters[k].update(c); }
  _maybeShuffle() {
    if (this.shoe.needsShuffle()) {
      this.shoe.shuffle();
      for (const k in this.counters) this.counters[k].reset();
      this.justShuffled = true;
    }
  }
  _drawVisible() { const c = this.shoe.draw(); this._count(c); return c; }
  _revealHole() {
    if (!this.dealerRevealed) {
      this._count(this.dealer[1]);
      this.dealerRevealed = true;
    }
  }

  deal(bet) {
    if (this.phase !== "betting" && this.phase !== "resolved")
      throw new Error("cannot deal now");
    bet = Number(bet);
    if (bet <= 0) throw new Error("bet must be positive");
    if (bet > this.bankroll) throw new Error("bet exceeds bankroll");

    this.justShuffled = false;
    this._maybeShuffle();

    this.bankroll -= bet;
    this.lastBet = bet;
    this.lastNet = 0;
    this.round += 1;
    this.dealerRevealed = false;
    this.message = "";

    const p1 = this._drawVisible();
    const dUp = this._drawVisible();
    const p2 = this._drawVisible();
    const dHole = this.shoe.draw();        // hidden until reveal

    this.dealer = [dUp, dHole];
    const hand = new Hand({ cards: [p1, p2], bet });
    this.hands = [hand];
    this.active = 0;

    const playerBJ = isBlackjack(hand.cards);
    const peekNatural = [1, 10].includes(dUp) && isBlackjack(this.dealer);
    if (peekNatural) {
      this._revealHole();
      if (playerBJ) {
        hand.status = "blackjack"; hand.outcome = "push";
        hand.payout = bet; this.bankroll += bet;
        this.lastNet = 0;
        this.message = "Push — both blackjacks.";
      } else {
        hand.status = "standing"; hand.outcome = "loss";
        hand.payout = 0;
        this.lastNet = -bet;
        this.message = "Dealer has blackjack.";
      }
      this.phase = "resolved"; this._log();
      return;
    }
    if (playerBJ) {
      this._revealHole();
      hand.status = "blackjack"; hand.outcome = "blackjack";
      const winnings = bet * this.rules.blackjack_payout;
      hand.payout = bet + winnings; this.bankroll += hand.payout;
      this.lastNet = winnings;
      this.message = `Blackjack! +${winnings}`;
      this.phase = "resolved"; this._log();
      return;
    }
    this.phase = "playing";
    this.message = "Your move.";
  }

  _current() {
    if (this.phase !== "playing") throw new Error("no hand to act on");
    return this.hands[this.active];
  }

  canDouble() {
    if (this.phase !== "playing") return false;
    const h = this._current();
    if (h.cards.length !== 2 || h.status !== "pending") return false;
    if (h.fromSplit && !this.rules.double_after_split) return false;
    if (!this.rules.double_any_two) {
      const [tot] = handTotal(h.cards);
      if (![9, 10, 11].includes(tot)) return false;
    }
    return this.bankroll >= h.bet;
  }
  canSplit() {
    if (this.phase !== "playing") return false;
    const h = this._current();
    if (h.cards.length !== 2 || h.cards[0] !== h.cards[1] || h.status !== "pending") return false;
    if (this.hands.length >= this.rules.max_split_hands) return false;
    if (h.cards[0] === 1 && h.fromSplit && !this.rules.resplit_aces) return false;
    return this.bankroll >= h.bet;
  }
  canSurrender() {
    if (this.phase !== "playing") return false;
    const h = this._current();
    return this.rules.late_surrender && h.cards.length === 2 &&
      !h.fromSplit && h.status === "pending";
  }

  hit() {
    const h = this._current();
    h.cards.push(this._drawVisible());
    const [tot] = handTotal(h.cards);
    if (tot > 21) { h.status = "busted"; this._advance(); }
    else if (tot === 21) { h.status = "standing"; this._advance(); }
  }
  stand() { this._current().status = "standing"; this._advance(); }
  double() {
    if (!this.canDouble()) throw new Error("double not allowed");
    const h = this._current();
    this.bankroll -= h.bet; h.bet *= 2;
    h.cards.push(this._drawVisible());
    const [tot] = handTotal(h.cards);
    h.status = tot > 21 ? "busted" : "standing";
    this._advance();
  }
  split() {
    if (!this.canSplit()) throw new Error("split not allowed");
    const h = this._current();
    this.bankroll -= h.bet;
    const rank = h.cards[0];
    const isAce = rank === 1;
    const c1 = this._drawVisible();
    const c2 = this._drawVisible();
    const newH = new Hand({ cards: [rank, c2], bet: h.bet, fromSplit: true, splitAce: isAce });
    h.cards = [rank, c1]; h.fromSplit = true; h.splitAce = isAce;
    this.hands.splice(this.active + 1, 0, newH);
    if (isAce) { h.status = "standing"; newH.status = "standing"; this._advance(); }
  }
  surrender() {
    if (!this.canSurrender()) throw new Error("surrender not allowed");
    const h = this._current();
    h.status = "surrendered"; h.outcome = "surrender";
    h.payout = h.bet * 0.5; this.bankroll += h.payout;
    this._advance();
  }

  _advance() {
    while (this.active < this.hands.length && this.hands[this.active].status !== "pending") this.active++;
    if (this.active >= this.hands.length) this._dealerTurn();
  }
  _dealerTurn() {
    this.phase = "dealer";
    const anyLive = this.hands.some(h => h.status === "standing");
    this._revealHole();
    if (anyLive) {
      while (true) {
        const [tot, soft] = handTotal(this.dealer);
        if (tot < 17) { this.dealer.push(this._drawVisible()); continue; }
        if (tot === 17 && soft && this.rules.dealer_hits_soft_17) { this.dealer.push(this._drawVisible()); continue; }
        break;
      }
    }
    this._settle();
  }
  _settle() {
    const [dTot] = handTotal(this.dealer);
    const dBust = dTot > 21;
    let net = 0;
    for (const h of this.hands) {
      if (h.outcome) { if (h.outcome === "surrender") net -= h.bet * 0.5; continue; }
      if (h.status === "busted") { h.outcome = "bust"; h.payout = 0; net -= h.bet; continue; }
      const [pTot] = handTotal(h.cards);
      if (dBust || pTot > dTot) {
        h.outcome = "win"; h.payout = h.bet * 2; this.bankroll += h.payout; net += h.bet;
      } else if (pTot < dTot) {
        h.outcome = "loss"; h.payout = 0; net -= h.bet;
      } else {
        h.outcome = "push"; h.payout = h.bet; this.bankroll += h.payout;
      }
    }
    this.lastNet = net;
    this.phase = "resolved";
    if (net > 0) this.message = `You win ${net}.`;
    else if (net < 0) this.message = `You lose ${-net}.`;
    else this.message = "Push.";
    this._log();
  }

  _log() {
    this.history.push({
      round: this.round, bet: this.lastBet, net: this.lastNet,
      bankroll: this.bankroll,
      hands: this.hands.map(h => ({ cards: h.cards.slice(), outcome: h.outcome, bet: h.bet })),
      dealer: this.dealer.slice(),
    });
    if (this.history.length > 20) this.history = this.history.slice(-20);
  }

  // ---- coach / state ------------------------------------------------------

  coach() {
    const dr = this.shoe.decksRemaining();
    const systems = {};
    for (const name in this.counters) {
      const c = this.counters[name];
      if (c.system.balanced) {
        const tc = (c.running / c.system.level) / Math.max(dr, 0.25);
        systems[name] = { running: c.running, true: Math.round(tc * 100) / 100, balanced: true };
      } else {
        const irc = ircFor(c.system, this.rules.num_decks);
        systems[name] = { running: c.running, irc, drift: c.running - irc, balanced: false };
      }
    }
    const hl = this.counters[HI_LO.name];
    const hlTc = (hl.running / hl.system.level) / Math.max(dr, 0.25);
    const sugBet = betFromSignal(hlTc);
    let sugPlay = null;
    if (this.phase === "playing") {
      const h = this._current();
      try {
        const a = bestAction(h.cards, this.dealer[0], this.rules, {
          canDouble: this.canDouble(),
          canSplit: this.canSplit(),
          canSurrender: this.canSurrender(),
        });
        sugPlay = actionLabel(a);
      } catch (e) { /* ignore */ }
    }
    return {
      decks_remaining: Math.round(dr * 100) / 100,
      systems, hi_lo_tc: Math.round(hlTc * 100) / 100,
      suggested_bet_units: sugBet, suggested_play: sugPlay,
    };
  }

  _cardLabel(c) { return c === 1 ? "A" : String(c); }
  _handView(h) {
    const [tot, soft] = handTotal(h.cards);
    return {
      cards: h.cards.map(c => this._cardLabel(c)),
      ranks: h.cards.slice(),
      total: tot, soft,
      status: h.status, bet: h.bet, outcome: h.outcome,
      payout: h.payout, from_split: h.fromSplit,
    };
  }
  _dealerView() {
    if (!this.dealer.length) return { cards: [], ranks: [], total: 0, soft: false, revealed: false };
    if (this.dealerRevealed) {
      const [tot, soft] = handTotal(this.dealer);
      return { cards: this.dealer.map(c => this._cardLabel(c)), ranks: this.dealer.slice(),
               total: tot, soft, revealed: true };
    }
    const up = this.dealer[0];
    return { cards: [this._cardLabel(up), "??"], ranks: [up, null],
             total: handTotal([up])[0], soft: up === 1, revealed: false };
  }

  state() {
    const pendingActive = this.phase === "playing" && this.hands.length > 0 &&
                          this.hands[this.active].status === "pending";
    return {
      phase: this.phase, bankroll: this.bankroll,
      starting_bankroll: this.startingBankroll,
      last_bet: this.lastBet, last_net: this.lastNet, round: this.round,
      rules: this.rules.describe(),
      rules_detail: {
        num_decks: this.rules.num_decks,
        h17: this.rules.dealer_hits_soft_17,
        das: this.rules.double_after_split,
        surrender: this.rules.late_surrender,
      },
      hands: this.hands.map(h => this._handView(h)),
      active: this.active,
      dealer: this._dealerView(),
      message: this.message,
      just_shuffled: this.justShuffled,
      actions: {
        can_hit:       pendingActive,
        can_stand:     pendingActive,
        can_double:    this.canDouble(),
        can_split:     this.canSplit(),
        can_surrender: this.canSurrender(),
        can_deal:      this.phase === "betting" || this.phase === "resolved",
      },
      coach: this.coach(),
      history: this.history.slice(-8),
    };
  }
}

// Expose everything for app.js.
window.bjtoolkit = { Rules, Shoe, Game, handTotal, isBlackjack, bestAction, actionLabel };
