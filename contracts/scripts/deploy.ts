/**
 * Deploys RAIL, TrainNFT, RewardVault and Depot, wires roles, and distributes the supply.
 *
 *   npx hardhat run scripts/deploy.ts                      # in-process test chain
 *   RPC_URL=... DEPLOYER_KEY=... npx hardhat run scripts/deploy.ts --network target
 *
 * Before mainnet: replace the single-address allocations below with real vesting
 * contracts and a multisig, and put admin roles behind a timelock.
 */
import { ethers } from 'hardhat';

const E = (n: number) => ethers.parseEther(String(n));

async function main() {
  const [deployer] = await ethers.getSigners();
  const treasury = process.env.TREASURY ?? deployer.address;
  const signer = process.env.REWARD_SIGNER ?? deployer.address;
  console.log('Deployer', deployer.address);

  // 1. Token: mint everything to the deployer, then distribute (keeps addresses flexible).
  const rail = await (await ethers.getContractFactory('RailToken')).deploy([deployer.address], [E(1_000_000_000)]);
  await rail.waitForDeployment();

  // 2. Reward vault: daily cap = 2x the month-0 scheduled emission per day (~1.07M RAIL).
  const vault = await (await ethers.getContractFactory('RewardVault')).deploy(
    deployer.address, await rail.getAddress(), signer, E(1_070_000),
  );
  await vault.waitForDeployment();

  const trains = await (await ethers.getContractFactory('TrainNFT')).deploy(
    deployer.address, treasury, process.env.METADATA_URI ?? 'https://api.cryptotrains.example/trains/',
  );
  await trains.waitForDeployment();

  // 3. Depot: $40 crate at a $0.02 launch price = 2000 RAIL.
  const depot = await (await ethers.getContractFactory('Depot')).deploy(
    deployer.address, await rail.getAddress(), await trains.getAddress(), await vault.getAddress(), treasury, E(2000),
  );
  await depot.waitForDeployment();

  await (await trains.grantRole(await trains.MINTER_ROLE(), await depot.getAddress())).wait();
  await (await trains.grantRole(await trains.GAME_ROLE(), signer)).wait();
  await (await vault.grantRole(await vault.SINK_ROLE(), signer)).wait();

  // 4. Allocation (see docs/ECONOMY.md). Team/sale should go to vesting contracts.
  await (await rail.transfer(await vault.getAddress(), E(400_000_000))).wait();
  if (treasury !== deployer.address) await (await rail.transfer(treasury, E(200_000_000))).wait();

  console.table({
    RAIL: await rail.getAddress(),
    TrainNFT: await trains.getAddress(),
    RewardVault: await vault.getAddress(),
    Depot: await depot.getAddress(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
