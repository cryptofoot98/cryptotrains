# CryptoTrains: game design

CryptoTrains is a play-to-earn railway game. You own locomotives as NFTs, dispatch them on delivery routes, and earn **RAIL** tokens for successful deliveries.

It follows the "own a vehicle, spend fuel, earn tokens" loop popularised by earlier vehicle P2E games. It changes the parts that made those games collapse: the vehicles are real NFTs you own and can trade, total payouts are capped, and the economy has real sinks. Everything below is implemented in [`packages/core`](../packages/core/src) and tuned in [`config.ts`](../packages/core/src/config.ts).

---

## 1. Core loop

```
 Buy crate (RAIL) ──► Train NFT ──► Dispatch on a route (costs 1 fuel)
        ▲                               │
        │                               ▼
  Refurbish / level up ◄── Repair ◄── Earn RAIL (in-game balance)
                                        │
                                        ▼
                         Claim to wallet (decaying tax) ──► sell / hold / reinvest
```

A session lasts a few minutes: check your yard, dispatch each train until its fuel runs out, repair anything worn, claim when the tax is low.

## 2. Trains (NFTs)

Each train is an ERC-721 token ([`TrainNFT.sol`](../contracts/contracts/TrainNFT.sol)).

**Immutable genes** (written on-chain at mint):

| Gene | Values | Effect |
|---|---|---|
| Rarity | Common → Mythic (6 tiers) | Fuel per day, rating band, repair cost |
| Family | Steam, Diesel, Electric, Maglev | +10 rating on its favoured terrain; distinct look |
| Base rating | Rolled inside the rarity band | Win chance on every route |
| Livery | 32-bit seed | Colours (cosmetic) |

**Progress** (game state, mirrored on-chain so secondary-market buyers can verify it): level, mileage, refurbishments.

| Rarity | Crate odds | Fuel/day | Base rating | Lifetime runs |
|---|---|---|---|---|
| Common | 50% | 2 | 100–139 | 240 |
| Uncommon | 27% | 3 | 140–179 | 360 |
| Rare | 13% | 4 | 180–219 | 480 |
| Epic | 6% | 5 | 220–259 | 600 |
| Legendary | 3% | 6 | 260–299 | 720 |
| Mythic | 1% | 8 | 300–339 | 960 |

**Family affinities:** Steam → Mountain, Diesel → Plains, Electric → Metro, Maglev → Coastal. Ten routes cycle through the four terrains, so every family has favoured routes at several difficulty levels. That creates a reason to own a mixed fleet.

## 3. Fuel

Each train holds `fuel = runs per day`. Fuel regenerates **continuously** (a full tank every 24 hours) instead of resetting at a fixed time, so players don't all hit the server at midnight and nothing is lost by playing late.

## 4. Routes and the win formula

Route tier *i* (1–10) has

- difficulty `D_i = 90 + 25·(i−1)`
- reward `W_i = 10 · 1.25^(i−1)` RAIL

The chance of delivering on time is logistic in the gap between rating and difficulty:

```
p(R, D) = clamp( 1 / (1 + e^(−(R − D)/20)) × conditionFactor,  3%, 97% )
```

- A train rated exactly at the route's difficulty has a 50% chance.
- Every +20 rating multiplies the odds by e (about 2.7×).
- Nothing is ever certain: the chance is clamped to 3–97%.

A failed run pays a flat consolation of **1 RAIL** (10% of the tier-1 reward) no matter which route was attempted. An earlier draft paid 10% of the *attempted* route's reward. The economy tests showed that a Common train then earned the most by picking the hardest route and failing 97% of the time. A regression test now guards against it.

**Why the curve works:** the expected value per run is `EV = p·W + (1−p)·1`. Moving up one tier multiplies the reward by 1.25 but moves the difficulty 1.25 scale units further away. Setting the derivative to zero, the EV-optimal route is the one where the win chance is roughly **73–88%**, for every train. Better trains therefore naturally play harder routes and still win most runs, which feels good. A player who wants more variance can take a harder route at a slightly lower EV. The route board in the client highlights the EV-best route.

## 5. Wear and repairs

Each run costs 4% condition. Above 50% condition there is no penalty. Below 50%, the win chance is scaled down linearly to zero at 0%:

```
conditionFactor(c) = 1 if c ≥ 0.5, else c / 0.5
```

Repair cost is linear in missing condition, and `repairFull[rarity]` is tuned to about **20% of the train's gross earnings**. Repairs are the main recurring sink. Half the RAIL spent is burned, half goes back into the reward pool.

## 6. Levelling

Successful runs give 1 XP. Levelling from L to L+1 needs `10·L` XP and `150·1.45^(L−1)` RAIL, and adds +4 rating (max level 10, +36 total). That's roughly 1.5 route tiers: worth it, but it doesn't turn a Common into a Mythic. Level costs are a sink with the same 50/50 burn/recycle split.

## 7. Mileage cap and refurbishing

Every train retires after `fuel × 120` runs, about 120 days of full play. A retired train stays a tradeable NFT. It can be **refurbished** for 60% of the current crate price, which resets mileage and condition.

This is the most important anti-inflation rule in the design: **it puts a hard ceiling on what any NFT can extract from the reward pool over its lifetime.** At full rewards a crate earns about 2× its cost over a lifetime. A busy network lowers that further (see §9).

## 8. Depot (minting)

A crate costs **$40 worth of RAIL**. A price keeper updates the RAIL price from a TWAP, limited to ±20% per hour so a compromised key can't sell crates for nothing. On-chain purchase takes two steps:

1. `buyCrate(maxPrice)` takes payment and records the block.
2. `openCrate(orderId)` runs 2 or more blocks later and rolls genes from that block's hash, which the buyer couldn't have known when paying.

For mainnet, replace the block hash with Chainlink VRF.

Crate revenue: **50% burned, 40% to the reward vault, 10% treasury.**

## 9. Rewards, the budget factor, and claiming

Gameplay is off-chain on an authoritative game server (fast, no gas per run). Each run's roll is **provably fair**: the server publishes `sha256(serverSeed)` before a session, and each roll is `HMAC_SHA256(serverSeed, clientSeed:nonce)` (see `rollFromHex` in `rng.ts`). Players can verify every result after the seed is revealed.

**Budget factor k.** Every reward is multiplied by

```
k = min(1, dailyBudget / demandAtK1)
dailyBudget = scheduledEmission(day) + recycledPool / 30
```

where `demandAtK1` is what all active trains would earn at k = 1. Total payouts can **never** exceed the budget, however many players join. That's the key difference from USD-pegged reward models: when the network gets crowded, each run pays less RAIL instead of printing more. k is published daily and shown in the client.

**Claiming.** Earnings build up as an in-game balance. Claiming moves them to the wallet through [`RewardVault.sol`](../contracts/contracts/RewardVault.sol), using an EIP-712 voucher the server signs for the player's *cumulative* earnings. The vault pays the difference, so replaying a voucher does nothing.

- Claim tax starts at **30%** and decays linearly to **0% over 15 days** since your last claim. Half is burned, half recycled.
- A global **daily payout cap** in the vault limits the damage if the signer key ever leaks.
- Repairs and level-ups can be paid from the unclaimed balance (the client does this first). That makes it convenient to reinvest instead of claiming and selling.

## 10. Anti-abuse

| Threat | Mitigation |
|---|---|
| Bots farming runs | Fuel caps runs per NFT, so a bot gains nothing over a human. No per-account limit is needed. |
| Multi-accounting | Pointless: earnings are per NFT, not per account. |
| Choosing your crate roll | Two-step buy/open with a future block hash (VRF on mainnet) |
| Server cheating on rolls | Provably fair seeds |
| Leaked signer key | Daily cap in the vault, pause, key rotation |
| Compromised price keeper | ±20%/hour step limit, hourly rate limit, buyer `maxPrice` guard |
| Admin abuse | Production: roles behind a multisig and timelock |

## 11. Roadmap ideas (not built yet)

- **Stations (land NFTs):** owners earn a small fee on runs that pass through their station. Gives long-term holders a reason to stay.
- **Wagons:** equipable NFTs that add capacity (reward multiplier) at the cost of rating.
- **Races / timetable leagues:** PvP weekly leaderboards funded from the recycled pool, not new emission.
- **Rentals ("scholarships"):** owners lend trains with an on-chain revenue split.
- **Cosmetic store:** liveries and horns sold for RAIL, 100% burned. This is pure non-extractive demand and the healthiest kind.
