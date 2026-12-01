import { expect } from 'chai';
import { ethers } from 'hardhat';
import { mine, time } from '@nomicfoundation/hardhat-network-helpers';

const E = (n: number | string) => ethers.parseEther(String(n));
const MAX_SUPPLY = E(1_000_000_000);

async function deploy() {
  const [admin, treasury, signer, alice, bob] = await ethers.getSigners();

  // Mint the whole supply to admin, then fund the vault and players after deployment.
  const Token = await ethers.getContractFactory('RailToken');
  const rail = await Token.deploy([admin.address], [MAX_SUPPLY]);

  const Vault = await ethers.getContractFactory('RewardVault');
  const vault = await Vault.deploy(admin.address, await rail.getAddress(), signer.address, E(1_000_000));

  const Train = await ethers.getContractFactory('TrainNFT');
  const trains = await Train.deploy(admin.address, treasury.address, 'https://api.cryptotrains.example/trains/');

  const Depot = await ethers.getContractFactory('Depot');
  const depot = await Depot.deploy(
    admin.address, await rail.getAddress(), await trains.getAddress(),
    await vault.getAddress(), treasury.address, E(2000),
  );
  await trains.grantRole(await trains.MINTER_ROLE(), await depot.getAddress());

  await rail.transfer(await vault.getAddress(), E(400_000_000));
  await rail.transfer(alice.address, E(100_000));
  await rail.transfer(bob.address, E(100_000));

  return { rail, vault, trains, depot, admin, treasury, signer, alice, bob };
}

async function signClaim(
  vault: Awaited<ReturnType<typeof deploy>>['vault'],
  signer: Awaited<ReturnType<typeof ethers.getSigners>>[number],
  player: string,
  cumulativeAmount: bigint,
  deadline: number,
) {
  const { chainId } = await ethers.provider.getNetwork();
  return signer.signTypedData(
    { name: 'CryptoTrains RewardVault', version: '1', chainId, verifyingContract: await vault.getAddress() },
    { Claim: [
      { name: 'player', type: 'address' },
      { name: 'cumulativeAmount', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ] },
    { player, cumulativeAmount, deadline },
  );
}

describe('RailToken', () => {
  it('mints exactly the max supply and nothing else', async () => {
    const { rail } = await deploy();
    expect(await rail.totalSupply()).to.equal(MAX_SUPPLY);
  });

  it('rejects a deployment that does not mint exactly the max supply', async () => {
    const [a] = await ethers.getSigners();
    const Token = await ethers.getContractFactory('RailToken');
    await expect(Token.deploy([a.address], [E(1)])).to.be.revertedWithCustomError(Token, 'WrongTotal');
  });
});

describe('Depot', () => {
  it('splits crate revenue 50% burn / 40% vault / 10% treasury and mints a train', async () => {
    const { rail, vault, trains, depot, treasury, alice } = await deploy();
    const price = await depot.cratePrice();
    const supplyBefore = await rail.totalSupply();
    const vaultBefore = await rail.balanceOf(await vault.getAddress());

    await rail.connect(alice).approve(await depot.getAddress(), price);
    await depot.connect(alice).buyCrate(price);

    expect(supplyBefore - (await rail.totalSupply())).to.equal((price * 50n) / 100n);
    expect((await rail.balanceOf(await vault.getAddress())) - vaultBefore).to.equal((price * 40n) / 100n);
    expect(await rail.balanceOf(treasury.address)).to.equal((price * 10n) / 100n);

    await expect(depot.connect(alice).openCrate(0)).to.be.revertedWithCustomError(depot, 'TooEarly');
    await mine(3);
    await expect(depot.connect(alice).openCrate(0)).to.emit(depot, 'CrateOpened');
    expect(await trains.ownerOf(1)).to.equal(alice.address);

    const g = await trains.genes(1);
    expect(g.rarity).to.be.lte(5);
    const p = await trains.progress(1);
    expect(p.level).to.equal(1);
  });

  it('only the buyer can open, and only once', async () => {
    const { rail, depot, alice, bob } = await deploy();
    await rail.connect(alice).approve(await depot.getAddress(), E(2000));
    await depot.connect(alice).buyCrate(E(2000));
    await mine(3);
    await expect(depot.connect(bob).openCrate(0)).to.be.revertedWithCustomError(depot, 'NotBuyer');
    await depot.connect(alice).openCrate(0);
    await expect(depot.connect(alice).openCrate(0)).to.be.revertedWithCustomError(depot, 'AlreadyOpened');
  });

  it('enforces the slippage guard', async () => {
    const { rail, depot, alice } = await deploy();
    await rail.connect(alice).approve(await depot.getAddress(), E(5000));
    await expect(depot.connect(alice).buyCrate(E(1999))).to.be.revertedWithCustomError(depot, 'PriceTooHigh');
  });

  it('limits price updates to +/-20% per hour', async () => {
    const { depot } = await deploy();
    await expect(depot.setCratePrice(E(2200))).to.be.revertedWithCustomError(depot, 'PriceUpdateTooSoon');
    await time.increase(3601);
    await expect(depot.setCratePrice(E(3000))).to.be.revertedWithCustomError(depot, 'PriceStepTooLarge');
    await depot.setCratePrice(E(2400));
    expect(await depot.cratePrice()).to.equal(E(2400));
  });

  it('rolls rarities that match the published odds (50/27/13/6/3/1)', async () => {
    const { depot } = await deploy();
    const counts = [0, 0, 0, 0, 0, 0];
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const seed = BigInt(ethers.keccak256(ethers.toBeHex(i, 32)));
      const [rarity, family, rating] = await depot.rollGenes(seed);
      counts[Number(rarity)]++;
      expect(family).to.be.lte(3);
      const min = [100, 140, 180, 220, 260, 300][Number(rarity)];
      expect(rating).to.be.gte(min).and.lt(min + 40);
    }
    const odds = [0.5, 0.27, 0.13, 0.06, 0.03, 0.01];
    odds.forEach((p, i) => expect(Math.abs(counts[i] / N - p)).to.be.lt(0.03));
  });
});

describe('RewardVault', () => {
  it('pays cumulative vouchers once, with decaying tax', async () => {
    const { rail, vault, signer, alice } = await deploy();
    await vault.connect(alice).register();
    expect(await vault.taxBps(alice.address)).to.equal(3000);

    await time.increase(15 * 86400);
    expect(await vault.taxBps(alice.address)).to.equal(0);

    const deadline = (await time.latest()) + 3600;
    const sig = await signClaim(vault, signer, alice.address, E(1000), deadline);
    const before = await rail.balanceOf(alice.address);
    await vault.connect(alice).claim(E(1000), deadline, sig);
    expect((await rail.balanceOf(alice.address)) - before).to.equal(E(1000));

    // Replaying the same voucher pays nothing.
    await expect(vault.connect(alice).claim(E(1000), deadline, sig)).to.be.revertedWithCustomError(vault, 'NothingToClaim');

    // Claiming again one second later: ~30% tax on the delta, half of it burned.
    const sig2 = await signClaim(vault, signer, alice.address, E(2000), deadline);
    const supply = await rail.totalSupply();
    const next = BigInt(await time.latest()) + 1n;
    await time.setNextBlockTimestamp(next);
    const elapsed = next - (await vault.lastClaimAt(alice.address));
    const decay = 15n * 86400n;
    const bps = (3000n * (decay - elapsed)) / decay;
    const tax = (E(1000) * bps) / 10_000n;
    await expect(vault.connect(alice).claim(E(2000), deadline, sig2))
      .to.emit(vault, 'Claimed')
      .withArgs(alice.address, E(1000), E(1000) - tax, tax / 2n, tax - tax / 2n);
    expect(supply - (await rail.totalSupply())).to.equal(tax / 2n);
  });

  it('rejects vouchers signed by the wrong key or for another player', async () => {
    const { vault, signer, alice, bob } = await deploy();
    const deadline = (await time.latest()) + 3600;
    const forged = await signClaim(vault, alice, alice.address, E(1000), deadline);
    await expect(vault.connect(alice).claim(E(1000), deadline, forged)).to.be.revertedWithCustomError(vault, 'BadSignature');
    const aliceSig = await signClaim(vault, signer, alice.address, E(1000), deadline);
    await expect(vault.connect(bob).claim(E(1000), deadline, aliceSig)).to.be.revertedWithCustomError(vault, 'BadSignature');
  });

  it('rejects expired vouchers', async () => {
    const { vault, signer, alice } = await deploy();
    const deadline = (await time.latest()) + 10;
    const sig = await signClaim(vault, signer, alice.address, E(1), deadline);
    await time.increase(60);
    await expect(vault.connect(alice).claim(E(1), deadline, sig)).to.be.revertedWithCustomError(vault, 'Expired');
  });

  it('enforces the global daily cap', async () => {
    const { vault, signer, alice, bob } = await deploy();
    const deadline = (await time.latest()) + 3600;
    await vault.connect(alice).claim(E(800_000), deadline, await signClaim(vault, signer, alice.address, E(800_000), deadline));
    await expect(
      vault.connect(bob).claim(E(300_000), deadline, await signClaim(vault, signer, bob.address, E(300_000), deadline)),
    ).to.be.revertedWithCustomError(vault, 'DailyCapExceeded');
  });
});
