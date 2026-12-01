# CryptoTrains

A play-to-earn railway game. Locomotives are NFTs, deliveries earn **RAIL** tokens, and the economy is designed to survive past the hype phase that killed earlier vehicle P2E games.

![The yard: four locomotive families across rarities](docs/img/yard.png)

## What's here

| Path | What it is |
|---|---|
| [`docs/GAME_DESIGN.md`](docs/GAME_DESIGN.md) | Mechanics: trains, fuel, routes, win formula, wear, levelling, mileage, crates, claiming, anti-abuse |
| [`docs/ECONOMY.md`](docs/ECONOMY.md) | Tokenomics: why earlier games failed, supply, emission schedule, payback maths, simulation findings |
| [`docs/ECONOMY_REPORT.md`](docs/ECONOMY_REPORT.md) | Generated tables and charts from the simulator (`npm run sim`) |
| [`packages/core`](packages/core/src) | The rules engine in TypeScript. One source of truth used by the simulator, the client and (later) the game server |
| [`packages/sim`](packages/sim/src) | Economy simulator: AMM market, player cohorts, emission, sinks, five scenarios |
| [`contracts`](contracts/contracts) | Solidity: `RailToken` (ERC-20), `TrainNFT` (ERC-721 + royalties), `Depot` (crates), `RewardVault` (signed claims, tax, daily cap) |
| [`apps/web`](apps/web/src) | Playable offline prototype: depot, yard, route board, run animation, claiming |

## Quick start

```bash
npm install

npm run dev          # play the prototype at http://localhost:5173
npm test             # core rule tests + contract tests
npm run sim          # re-run the economy simulation → docs/ECONOMY_REPORT.md
```

Contracts only:

```bash
cd contracts
npx hardhat test
npx hardhat run scripts/deploy.ts                 # deploys to an in-process chain
SOLCJS=1 npx hardhat test                         # if binaries.soliditylang.org is blocked
```

## The game in 30 seconds

1. **Open a crate** ($40 of RAIL) to get a train: one of 6 rarities and 4 families (Steam, Diesel, Electric, Maglev), each with its own terrain bonus.
2. **Dispatch** it on one of 10 routes. Win chance is `1 / (1 + e^-((rating − difficulty)/20))`. Harder routes pay more, and the board highlights the best expected payout.
3. Each run uses **1 fuel** (a full tank every 24h) and **4% condition**. **Repair** and **level up** with RAIL.
4. After `fuel × 120` runs the train **retires**. Refurbish it for 60% of the crate price.
5. **Claim** earnings to your wallet. The tax drops from 30% to 0% over 15 days since your last claim.

## Economy in 30 seconds

- Fixed 1B supply; 40% is a play-reward pool emitted on a decaying schedule.
- **Budget factor k:** rewards scale down when the network is crowded, so payouts never exceed the budget.
- Burns on crates, refurbishing, repairs, levelling and claim tax; the other half of each is recycled into the reward pool.
- In simulation, a legacy-style USD-pegged model drains its 400M pool in about 270 days and collapses. The CryptoTrains model emits about 200M over 18 months, burns more than that, and is still running at day 540.

![Cumulative RAIL emitted per scenario](docs/charts/emitted.svg)

## Architecture (production target)

```
 Browser client ──► Game server (authoritative runs, provably-fair rolls, k, vouchers)
      │                    │
      │ wallet             │ EIP-712 claim vouchers, setProgress()
      ▼                    ▼
  Depot.sol ──mint──► TrainNFT.sol          RewardVault.sol ◄── crate share, tax recycle
      │                                          │
      └── burn / vault / treasury ──► RailToken.sol (fixed supply, burnable)
```

Target chain: any EVM chain. Pick a low-fee L2 or sidechain (Base, Arbitrum, Polygon, BNB Chain) so crate buys and claims cost cents.

## Before mainnet

- [ ] Chainlink VRF (or equivalent) for crate rolls
- [ ] Vesting contracts for team and sale; admin roles behind a multisig and timelock
- [ ] Game server: run resolution, provably-fair seeds, budget-factor publisher, voucher signer (KMS/HSM)
- [ ] Wallet connection in the client (wagmi/viem) replacing the offline mock
- [ ] External smart-contract audit
- [ ] Legal review (loot boxes and token classification vary by jurisdiction)
