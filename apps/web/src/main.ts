import {
  AFFINITY, AFFINITY_BONUS, CLAIM_TAX, DEPOT, LEVEL, MILEAGE, ROUTES, RARITY, RUN, SINK_SPLIT,
  canLevelUp, claimTaxRate, conditionFactor, currentFuel, effectiveRating, expectedReward,
  levelUpCost, maxFuel, mileageCap, mulberry32, msUntilNextFuel, newTrain, repairCost,
  resolveRun, rollGenes, successChance, xpToNext,
  type Route, type Train,
} from '@cryptotrains/core';
import { RARITY_COLOR, drawScene, drawTrain } from './draw';

// ---------------------------------------------------------------------------
// State (persisted in localStorage). In production this lives on the game server
// and the RAIL wallet balance is the player's on-chain balance.
// ---------------------------------------------------------------------------
const TOKEN_PRICE = 0.02; // USD, fixed in the prototype
const BUDGET_FACTOR = 1; // k; the server publishes this daily
const STORAGE_KEY = 'cryptotrains.v1';

interface LogEntry { at: number; text: string }
interface State {
  seed: number;
  clockOffset: number; // ms added by "skip time"
  wallet: number; // on-chain RAIL
  unclaimed: number; // in-game RAIL, claimable via RewardVault voucher
  lastClaimAt: number;
  nextId: number;
  trains: Train[];
  burned: number;
  recycled: number;
  log: LogEntry[];
}

function freshState(): State {
  const now = Date.now();
  return {
    seed: Math.floor(Math.random() * 2 ** 31),
    clockOffset: 0,
    wallet: 6000,
    unclaimed: 0,
    lastClaimAt: now,
    nextId: 1,
    trains: [],
    burned: 0,
    recycled: 0,
    log: [{ at: now, text: 'Welcome aboard! You have 6,000 test RAIL. Open a crate at the Depot.' }],
  };
}

function load(): State {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as State;
  } catch { /* storage unavailable */ }
  return freshState();
}

let state = load();
let rng = mulberry32(state.seed + state.nextId * 7919 + state.log.length);
const now = () => Date.now() + state.clockOffset;

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
}

function log(text: string) {
  state.log.unshift({ at: now(), text });
  state.log = state.log.slice(0, 80);
}

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (p: number) => `${Math.round(p * 100)}%`;
const crateRail = () => DEPOT.CRATE_USD / TOKEN_PRICE;
const refurbRail = () => crateRail() * MILEAGE.REFURBISH_FRACTION;
const daysSinceClaim = () => (now() - state.lastClaimAt) / 86_400_000;

function spend(amount: number, burnShare: number, recycleShare: number) {
  state.burned += amount * burnShare;
  state.recycled += amount * recycleShare;
}

function trainName(t: Train) {
  return `${t.family} #${t.id}`;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
const view = document.getElementById('view')!;
const modal = document.getElementById('modal') as HTMLDialogElement;
let tab: 'yard' | 'depot' | 'office' = 'yard';

function renderWallet() {
  document.getElementById('wallet')!.innerHTML = `
    <div><span>Wallet</span><b>${fmt(state.wallet)} RAIL</b></div>
    <div><span>Unclaimed</span><b>${fmt(state.unclaimed, 2)} RAIL</b></div>
    <div><span>Claim tax now</span><b>${pct(claimTaxRate(daysSinceClaim()))}</b></div>
    <div><span>Reward factor k</span><b>${BUDGET_FACTOR.toFixed(2)}</b></div>`;
}

function trainCanvas(t: Train, w = 300, h = 120) {
  const cv = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const rail = drawScene(ctx, ['Plains', 'Mountain', 'Coastal', 'Metro'][t.livery % 4] as Route['terrain'], w, h, t.livery % 500);
  drawTrain(ctx, t, (w - 140) / 2, rail, 1);
  if (t.retired) {
    ctx.fillStyle = 'rgb(0 0 0 / 0.45)'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff'; ctx.font = '600 16px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('RETIRED · refurbish to run again', w / 2, h / 2);
  }
  return cv;
}

function renderYard() {
  if (state.trains.length === 0) {
    view.innerHTML = `<div class="empty"><p>Your yard is empty.</p><button id="goDepot">Go to the Depot</button></div>`;
    document.getElementById('goDepot')!.onclick = () => setTab('depot');
    return;
  }
  const t0 = now();
  view.innerHTML = `<div class="grid" id="yard"></div>`;
  const grid = document.getElementById('yard')!;
  for (const t of state.trains) {
    const fuel = currentFuel(t, t0);
    const card = document.createElement('div');
    card.className = 'card';
    card.appendChild(trainCanvas(t));
    const next = msUntilNextFuel(t, t0);
    const body = document.createElement('div');
    body.className = 'body';
    body.innerHTML = `
      <div class="row"><h3>${trainName(t)}</h3><span class="rarity" style="background:${RARITY_COLOR[t.rarity]}">${t.rarity}</span></div>
      <div class="stats">
        <span>Rating <b>${effectiveRating(t)}</b></span>
        <span>Level <b>${t.level}</b> <small>(${t.xp}/${t.level < LEVEL.MAX ? xpToNext(t.level) : '-'} xp)</small></span>
        <span>Fuel <b>${Math.floor(fuel)}/${maxFuel(t)}</b> ${next > 0 ? `<small>+1 in ${Math.ceil(next / 60000)}m</small>` : ''}</span>
        <span>Mileage <b>${t.mileage}/${mileageCap(t)}</b></span>
      </div>
      <div><small class="muted">Condition ${pct(t.condition)}${t.condition < RUN.WEAR_THRESHOLD ? ' · <b style="color:var(--bad)">worn: lower win chance</b>' : ''}</small>
        <div class="bar"><i style="width:${t.condition * 100}%;background:${t.condition < RUN.WEAR_THRESHOLD ? 'var(--bad)' : 'var(--good)'}"></i></div></div>
      <div class="actions"></div>`;
    const actions = body.querySelector('.actions')!;
    const btn = (label: string, enabled: boolean, onClick: () => void, ghost = false) => {
      const b = document.createElement('button');
      b.textContent = label; b.disabled = !enabled; b.onclick = onClick;
      if (ghost) b.className = 'ghost';
      actions.appendChild(b);
    };
    if (t.retired) {
      btn(`Refurbish (${fmt(refurbRail())} RAIL)`, state.wallet >= refurbRail(), () => refurbish(t));
    } else {
      btn('Dispatch', fuel >= 1, () => openRouteBoard(t));
      const rc = repairCost(t);
      btn(`Repair (${fmt(rc, 1)})`, rc > 0 && state.unclaimed + state.wallet >= rc, () => repair(t), true);
      if (t.level < LEVEL.MAX) btn(`Level up (${fmt(levelUpCost(t.level))})`, canLevelUp(t) && state.unclaimed + state.wallet >= levelUpCost(t.level), () => levelUp(t), true);
    }
    card.appendChild(body);
    grid.appendChild(card);
  }
}

function renderDepot() {
  const odds = Object.entries(RARITY)
    .map(([r, c]) => `<tr><td><span class="rarity" style="background:${RARITY_COLOR[r as keyof typeof RARITY_COLOR]}">${r}</span></td><td>${pct(c.mintChance)}</td><td>${c.fuel}</td><td>${c.ratingMin}–${c.ratingMax}</td><td>${c.fuel * MILEAGE.LIFETIME_DAYS}</td></tr>`)
    .join('');
  view.innerHTML = `
    <div class="panel flex">
      <div><div class="muted">Locomotive crate</div><div class="big">${fmt(crateRail())} RAIL</div><div class="muted">$${DEPOT.CRATE_USD} at $${TOKEN_PRICE}/RAIL</div></div>
      <button id="buy" ${state.wallet < crateRail() ? 'disabled' : ''}>Buy & open crate</button>
      <div class="muted" style="max-width:420px;font-size:13px">On-chain, crates are bought and opened in two steps so nobody can pick their roll. ${pct(DEPOT.SPLIT_BURN)} of the price is burned, ${pct(DEPOT.SPLIT_REWARD_POOL)} goes back into the reward pool, and ${pct(DEPOT.SPLIT_TREASURY)} goes to the treasury.</div>
    </div>
    <div class="scroll"><table><thead><tr><th>Rarity</th><th>Odds</th><th>Fuel / day</th><th>Base rating</th><th>Lifetime runs</th></tr></thead><tbody>${odds}</tbody></table></div>`;
  document.getElementById('buy')!.onclick = buyCrate;
}

function renderOffice() {
  const tax = claimTaxRate(daysSinceClaim());
  const net = state.unclaimed * (1 - tax);
  view.innerHTML = `
    <div class="panel flex">
      <div><div class="muted">Unclaimed earnings</div><div class="big">${fmt(state.unclaimed, 2)} RAIL</div>
        <div class="muted">Tax ${pct(tax)} now · falls to 0% ${CLAIM_TAX.DECAY_DAYS} days after your last claim</div></div>
      <button id="claim" ${state.unclaimed <= 0 ? 'disabled' : ''}>Claim ${fmt(net, 2)} RAIL</button>
    </div>
    <div class="panel">
      <div class="flex"><div><div class="muted">You burned</div><b>${fmt(state.burned, 1)} RAIL</b></div>
      <div><div class="muted">You recycled to the reward pool</div><b>${fmt(state.recycled, 1)} RAIL</b></div></div>
    </div>
    <div class="panel"><h3 style="margin-top:0">Logbook</h3><div class="log">${state.log.map((l) => `<div><small class="muted">${new Date(l.at).toLocaleString()}</small> ${l.text}</div>`).join('')}</div></div>`;
  document.getElementById('claim')!.onclick = claim;
}

function render() {
  renderWallet();
  document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'yard') renderYard();
  else if (tab === 'depot') renderDepot();
  else renderOffice();
  save();
}

function setTab(t: typeof tab) { tab = t; render(); }

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
/** Pay from unclaimed in-game balance first, then the wallet (as the real game does for sinks). */
function paySink(amount: number) {
  const fromUnclaimed = Math.min(state.unclaimed, amount);
  state.unclaimed -= fromUnclaimed;
  state.wallet -= amount - fromUnclaimed;
  spend(amount, SINK_SPLIT.BURN, SINK_SPLIT.REWARD_POOL);
}

function buyCrate() {
  const price = crateRail();
  if (state.wallet < price) return;
  state.wallet -= price;
  spend(price, DEPOT.SPLIT_BURN, DEPOT.SPLIT_REWARD_POOL);
  const genes = rollGenes(rng, state.nextId++);
  const t = newTrain(genes, now());
  state.trains.push(t);
  log(`Opened a crate: <b>${t.rarity}</b> ${t.family} #${t.id} (rating ${t.baseRating}).`);
  save();
  modal.innerHTML = `<h2>Crate opened!</h2><div class="result" style="color:${RARITY_COLOR[t.rarity]}">${t.rarity} ${t.family}</div>`;
  modal.appendChild(trainCanvas(t, 600, 220)).style.width = '100%';
  const p = document.createElement('p');
  p.innerHTML = `Rating <b>${t.baseRating}</b> · ${maxFuel(t)} runs/day · ${mileageCap(t)} lifetime runs`;
  modal.appendChild(p);
  const ok = document.createElement('button'); ok.textContent = 'To the yard';
  ok.onclick = () => { modal.close(); setTab('yard'); };
  modal.appendChild(ok);
  modal.showModal();
  render();
}

function repair(t: Train) {
  const cost = repairCost(t);
  paySink(cost);
  t.condition = 1;
  log(`Repaired ${trainName(t)} for ${fmt(cost, 1)} RAIL.`);
  render();
}

function levelUp(t: Train) {
  const cost = levelUpCost(t.level);
  paySink(cost);
  t.xp -= xpToNext(t.level);
  t.level += 1;
  log(`${trainName(t)} reached level ${t.level} (+${LEVEL.RATING_PER_LEVEL} rating) for ${fmt(cost)} RAIL.`);
  render();
}

function refurbish(t: Train) {
  const cost = refurbRail();
  state.wallet -= cost;
  spend(cost, DEPOT.SPLIT_BURN, DEPOT.SPLIT_REWARD_POOL);
  t.retired = false; t.mileage = 0; t.condition = 1;
  log(`Refurbished ${trainName(t)} for ${fmt(cost)} RAIL. Good as new.`);
  render();
}

function claim() {
  const tax = claimTaxRate(daysSinceClaim());
  const gross = state.unclaimed;
  const taxAmt = gross * tax;
  state.wallet += gross - taxAmt;
  spend(taxAmt, CLAIM_TAX.SPLIT_BURN, CLAIM_TAX.SPLIT_REWARD_POOL);
  state.unclaimed = 0;
  state.lastClaimAt = now();
  log(`Claimed ${fmt(gross - taxAmt, 2)} RAIL (tax ${pct(tax)}).`);
  render();
}

function openRouteBoard(t: Train) {
  const cf = conditionFactor(t.condition);
  let bestTier = 1, bestEv = -1;
  const rows = ROUTES.map((r) => {
    const ev = expectedReward(effectiveRating(t, r), r, cf);
    if (ev > bestEv) { bestEv = ev; bestTier = r.tier; }
    return { r, p: successChance(effectiveRating(t, r), r, cf), ev };
  });
  modal.innerHTML = `<h2>Dispatch ${trainName(t)}</h2>
    <p class="muted">Rating ${effectiveRating(t)}. ${t.family} trains get +${AFFINITY_BONUS} on ${AFFINITY[t.family]} routes. The highlighted route has the best expected payout.</p>
    <div class="scroll"><table><thead><tr><th>Route</th><th>Terrain</th><th>Win</th><th>Reward</th><th>Expected</th><th></th></tr></thead><tbody>
    ${rows.map(({ r, p, ev }) => `<tr class="${r.tier === bestTier ? 'best' : ''}"><td>T${r.tier} ${r.name}</td><td>${r.terrain}</td><td>${pct(p)}</td><td>${fmt(r.reward * BUDGET_FACTOR, 1)}</td><td>${fmt(ev * BUDGET_FACTOR, 1)}</td><td><button data-tier="${r.tier}">Go</button></td></tr>`).join('')}
    </tbody></table></div><p><button class="ghost" id="cancel">Cancel</button></p>`;
  modal.querySelectorAll<HTMLButtonElement>('button[data-tier]').forEach((b) => {
    b.onclick = () => dispatch(t, ROUTES[Number(b.dataset.tier) - 1]);
  });
  (modal.querySelector('#cancel') as HTMLButtonElement).onclick = () => modal.close();
  if (!modal.open) modal.showModal();
}

function dispatch(t: Train, route: Route) {
  const res = resolveRun(t, route, now(), BUDGET_FACTOR, rng);
  Object.assign(t, res.train);
  state.unclaimed += res.reward;
  log(`${trainName(t)} on ${route.name}: ${res.success ? '<b style="color:var(--good)">delivered</b>' : '<b style="color:var(--bad)">delayed</b>'} (${pct(res.chance)} chance) +${fmt(res.reward, 2)} RAIL.`);
  save();

  modal.innerHTML = `<h2>${route.name}</h2><p class="muted">T${route.tier} · ${route.terrain} · win chance ${pct(res.chance)}</p>`;
  const W = 680, H = 220;
  const cv = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = '100%';
  modal.appendChild(cv);
  const outcome = document.createElement('div');
  modal.appendChild(outcome);
  const ctx = cv.getContext('2d')!;
  ctx.scale(dpr, dpr);

  const duration = 2600;
  const stopAt = res.success ? 1 : 0.35 + rng() * 0.4;
  const start = performance.now();
  const frame = (ts: number) => {
    const raw = Math.min(1, (ts - start) / duration);
    const prog = Math.min(raw, stopAt);
    const eased = prog < stopAt ? prog : stopAt;
    const offset = eased * 1400;
    const rail = drawScene(ctx, route.terrain, W, H, offset);
    // Station at the far end
    ctx.fillStyle = '#7a5c3e'; ctx.fillRect(W - 70, rail - 46, 60, 46);
    ctx.fillStyle = '#c8553d'; ctx.beginPath(); ctx.moveTo(W - 78, rail - 46); ctx.lineTo(W - 40, rail - 66); ctx.lineTo(W - 2, rail - 46); ctx.fill();
    const tx = 10 + eased * (W - 240);
    if (!res.success && raw >= stopAt) {
      ctx.fillStyle = 'rgb(140 140 140 / 0.7)';
      for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(tx + 110 + i * 8, rail - 70 - i * 10, 10 + i * 3, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#c0392b'; ctx.beginPath(); ctx.arc(tx + 170, rail - 60, 7, 0, Math.PI * 2); ctx.fill(); // red signal
    }
    drawTrain(ctx, t, tx, rail, 0.9, eased * 60);
    if (raw < 1) requestAnimationFrame(frame);
    else {
      outcome.innerHTML = `<div class="result ${res.success ? 'win' : 'lose'}">${res.success ? 'Delivered on time!' : 'Signal failure, delivery delayed'}</div>
        <p>+${fmt(res.reward, 2)} RAIL to unclaimed earnings · +${res.xpGained} XP · condition now ${pct(t.condition)}${t.retired ? ' · <b>this train has reached its mileage cap and retired</b>' : ''}</p>`;
      const again = document.createElement('button');
      again.textContent = 'Dispatch again';
      again.disabled = currentFuel(t, now()) < 1 || t.retired;
      again.onclick = () => openRouteBoard(t);
      const close = document.createElement('button');
      close.className = 'ghost'; close.textContent = 'Back to yard'; close.style.marginLeft = '8px';
      close.onclick = () => { modal.close(); render(); };
      outcome.append(again, close);
      render();
    }
  };
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) => {
  b.onclick = () => setTab(b.dataset.tab as typeof tab);
});
document.getElementById('skip')!.onclick = () => {
  state.clockOffset += 6 * 3_600_000;
  log('Skipped ahead 6 hours (prototype only).');
  render();
};
document.getElementById('reset')!.onclick = () => {
  if (!confirm('Reset all prototype progress?')) return;
  state = freshState();
  rng = mulberry32(state.seed);
  render();
};
setInterval(() => { if (!modal.open) renderWallet(); }, 30_000);
render();
