// UI driver for the static bjtoolkit table.
// All game logic lives in game.js — this file just renders state and
// forwards button/key presses into the local Game instance.

const SUITS = ["♠", "♥", "♦", "♣"]; // ♠ ♥ ♦ ♣
const SUIT_COLOR = { "♠": "black", "♣": "black",
                     "♥": "red",   "♦": "red" };

function pickSuit(seed) {
  let h = 0;
  for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return SUITS[h % SUITS.length];
}

const $ = (id) => document.getElementById(id);

// ---------- persistent state ----------
const STORAGE_KEY = "bjtoolkit-state";

function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (s && typeof s.bankroll === "number") return s;
  } catch (_) {}
  return null;
}
function saveBankroll() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      bankroll: game.bankroll, round: game.round,
    }));
  } catch (_) {}
}

// ---------- engine ----------
const rules = new bjtoolkit.Rules();
const saved = loadSaved();
const game = new bjtoolkit.Game(rules, {
  bankroll: saved ? saved.bankroll : 1000,
});
let currentBet = 10;
let state = null;
const prevCardCounts = { dealer: 0, hands: [] };

// ---------- card rendering ----------
function cardEl(rank, suit, isNew) {
  if (rank === "??") {
    const c = document.createElement("div");
    c.className = "card back";
    if (isNew) c.classList.add("deal-in");
    return c;
  }
  const c = document.createElement("div");
  c.className = "card " + SUIT_COLOR[suit];
  if (isNew) c.classList.add("deal-in");
  c.innerHTML =
    `<div class="rank">${rank}</div>` +
    `<div class="center">${suit}</div>` +
    `<div class="suit">${suit}</div>`;
  return c;
}

function renderHand(container, cards, seedPrefix, prevCount) {
  container.innerHTML = "";
  cards.forEach((rank, i) => {
    const suit = pickSuit(`${seedPrefix}-${i}-${rank}`);
    const isNew = i >= prevCount;
    container.appendChild(cardEl(rank, suit, isNew));
  });
}

function sign(n) {
  if (n === null || n === undefined) return "—";
  return (n > 0 ? "+" : "") + n;
}
function signClass(n) {
  if (n === null || n === undefined || n === 0) return "";
  return n > 0 ? "pos" : "neg";
}
function fmt(n) {
  if (n === null || n === undefined) return "—";
  return Number.isInteger(n) ? n.toString() : n.toFixed(2);
}

// ---------- main render ----------
function render() {
  state = game.state();
  $("rules").textContent = state.rules;
  $("bankroll").textContent = fmt(state.bankroll);
  $("round").textContent = state.round;

  const ln = $("lastnet");
  if (state.last_net > 0) { ln.textContent = "+" + fmt(state.last_net); ln.className = "value up"; }
  else if (state.last_net < 0) { ln.textContent = fmt(state.last_net); ln.className = "value down"; }
  else { ln.textContent = state.round ? "0" : "—"; ln.className = "value"; }

  $("message").textContent = state.message || "";

  // dealer
  renderHand($("dealer-cards"), state.dealer.cards, `r${state.round}-d`, prevCardCounts.dealer);
  prevCardCounts.dealer = state.dealer.cards.length;
  const dt = $("dealer-total");
  dt.className = "total";
  if (state.dealer.revealed) {
    dt.textContent = `${state.dealer.total}${state.dealer.soft ? " (soft)" : ""}`;
    if (state.dealer.total > 21) dt.classList.add("bust");
  } else {
    dt.textContent = state.dealer.cards.length
      ? `showing ${state.dealer.total}${state.dealer.soft ? " (soft)" : ""}`
      : "";
  }

  // player
  const row = $("player-row");
  row.innerHTML = "";
  while (prevCardCounts.hands.length < state.hands.length) prevCardCounts.hands.push(0);
  if (prevCardCounts.hands.length > state.hands.length) prevCardCounts.hands.length = state.hands.length;

  state.hands.forEach((h, i) => {
    const div = document.createElement("div");
    div.className = "hand" + (i === state.active && state.phase === "playing" ? " active" : "");
    const cardsBox = document.createElement("div");
    cardsBox.className = "cards";
    div.appendChild(cardsBox);
    renderHand(cardsBox, h.cards, `r${state.round}-p${i}`, prevCardCounts.hands[i] || 0);
    prevCardCounts.hands[i] = h.cards.length;

    const total = document.createElement("div");
    total.className = "total";
    if (h.total > 21) total.classList.add("bust");
    if (h.status === "blackjack") total.classList.add("bj");
    total.textContent = `${h.total}${h.soft ? " (soft)" : ""}${h.status === "blackjack" ? " — BLACKJACK" : ""}`;
    div.appendChild(total);

    const meta = document.createElement("div");
    meta.className = "meta";
    const outcomeText = h.outcome ? h.outcome.toUpperCase() : "";
    meta.innerHTML = `<span>bet ${fmt(h.bet)}</span>` +
      (outcomeText ? `<span class="outcome ${h.outcome}">${outcomeText}</span>` : "");
    div.appendChild(meta);
    row.appendChild(div);
  });

  if (state.hands.length === 0) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.style.padding = "30px";
    empty.textContent = "no hand in play";
    row.appendChild(empty);
  }

  // controls
  const a = state.actions;
  $("btn-hit").disabled       = !a.can_hit;
  $("btn-stand").disabled     = !a.can_stand;
  $("btn-double").disabled    = !a.can_double;
  $("btn-split").disabled     = !a.can_split;
  $("btn-surrender").disabled = !a.can_surrender;
  $("btn-deal").disabled      = !a.can_deal || currentBet <= 0 || currentBet > state.bankroll;

  for (const act of ["hit","stand","double","split","surrender"]) {
    document.querySelector(`[data-act="${act}"]`).classList.remove("recommended");
  }
  if (state.phase === "playing" && state.coach.suggested_play) {
    const map = { HIT:"hit", STAND:"stand", DOUBLE:"double",
                  SPLIT:"split", SURRENDER:"surrender" };
    const id = map[state.coach.suggested_play];
    if (id) document.querySelector(`[data-act="${id}"]`).classList.add("recommended");
  }

  $("bet-area").style.display = a.can_deal ? "flex" : "none";
  $("action-area").style.display = state.phase === "playing" ? "flex" : "none";

  // coach
  const c = state.coach;
  $("decks").textContent = c.decks_remaining.toFixed(2);
  const pct = Math.max(0, Math.min(1, c.decks_remaining / state.rules_detail.num_decks));
  $("decks-bar").style.width = (pct * 100).toFixed(1) + "%";
  $("shuffled-flag").hidden = !state.just_shuffled;

  const tbody = $("systems-body");
  tbody.innerHTML = "";
  for (const name of ["Hi-Lo", "KO", "Omega II"]) {
    const sys = c.systems[name];
    if (!sys) continue;
    const tr = document.createElement("tr");
    const tcCell = sys.balanced
      ? `<td class="num ${signClass(sys.true)}">${sign(sys.true)}</td>`
      : `<td class="num muted" title="KO raw RC; IRC ${sign(sys.irc)}">${sign(sys.drift)}</td>`;
    tr.innerHTML = `<td>${name}</td>` +
                   `<td class="num ${signClass(sys.running)}">${sign(sys.running)}</td>` +
                   tcCell;
    tbody.appendChild(tr);
  }

  const units = c.suggested_bet_units;
  $("suggest-bet").textContent = `${units} unit${units === 1 ? "" : "s"}`;
  $("suggest-play").textContent = c.suggested_play || "—";
  $("suggest-play-note").textContent =
    state.phase === "playing" ? "basic strategy" :
    (state.phase === "betting" || state.phase === "resolved") ? "deal a hand to see advice" :
    "";

  const hl = $("history");
  hl.innerHTML = "";
  if (state.history.length === 0) {
    const li = document.createElement("li");
    li.className = "muted"; li.textContent = "no rounds yet";
    hl.appendChild(li);
  } else {
    state.history.slice().reverse().forEach(h => {
      const li = document.createElement("li");
      const cls = h.net > 0 ? "up" : (h.net < 0 ? "down" : "");
      li.innerHTML = `<span>#${h.round}</span><span>bet ${fmt(h.bet)}</span>` +
                     `<span class="net ${cls}">${h.net > 0 ? "+" : ""}${fmt(h.net)}</span>`;
      hl.appendChild(li);
    });
  }

  $("bet-amount").textContent = fmt(currentBet);
}

// ---------- actions ----------
function deal() {
  if (currentBet <= 0) currentBet = state?.last_bet || 10;
  if (currentBet > game.bankroll) currentBet = game.bankroll;
  if (currentBet <= 0) { alert("Bankroll exhausted. Hit Reset to start over."); return; }
  try { game.deal(currentBet); } catch (e) { alert(e.message); }
  saveBankroll(); render();
}
function act(name) {
  try { game[name](); } catch (e) { alert(e.message); }
  saveBankroll(); render();
}
function reset() {
  if (!confirm("Reset the shoe and bankroll?")) return;
  game.shoe.shuffle();
  for (const k in game.counters) game.counters[k].reset();
  game.bankroll = game.startingBankroll;
  game.hands = []; game.dealer = []; game.dealerRevealed = false;
  game.lastNet = 0; game.round = 0; game.phase = "betting";
  game.message = "Place your bet."; game.history = [];
  prevCardCounts.dealer = 0; prevCardCounts.hands = [];
  saveBankroll(); render();
}

// ---------- input wiring ----------
function setupChips() {
  document.querySelectorAll(".chip").forEach(c => {
    c.addEventListener("click", () => {
      currentBet += Number(c.dataset.amt);
      render();
    });
  });
  $("bet-clear").addEventListener("click", () => { currentBet = 0; render(); });
  $("bet-suggest").addEventListener("click", () => {
    if (state?.coach) {
      currentBet = state.coach.suggested_bet_units * 10;
      render();
    }
  });
}
function setupActions() {
  $("btn-deal").addEventListener("click", deal);
  $("btn-hit").addEventListener("click", () => act("hit"));
  $("btn-stand").addEventListener("click", () => act("stand"));
  $("btn-double").addEventListener("click", () => act("double"));
  $("btn-split").addEventListener("click", () => act("split"));
  $("btn-surrender").addEventListener("click", () => act("surrender"));
  $("btn-reset").addEventListener("click", reset);
}
function setupKeys() {
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    const k = e.key.toLowerCase();
    if (k === " ") {
      if (state?.actions?.can_deal) { e.preventDefault(); deal(); }
    } else if (k === "h" && state?.actions?.can_hit) act("hit");
    else if (k === "s" && state?.actions?.can_stand) act("stand");
    else if (k === "d" && state?.actions?.can_double) act("double");
    else if (k === "p" && state?.actions?.can_split) act("split");
    else if (k === "u" && state?.actions?.can_surrender) act("surrender");
  });
}

document.addEventListener("DOMContentLoaded", () => {
  setupChips(); setupActions(); setupKeys();
  render();
});
