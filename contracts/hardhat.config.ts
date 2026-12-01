import { HardhatUserConfig, subtask } from 'hardhat/config';
import { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } from 'hardhat/builtin-tasks/task-names';
import '@nomicfoundation/hardhat-ethers';
import '@nomicfoundation/hardhat-chai-matchers';
import '@typechain/hardhat';
import path from 'node:path';

const SOLC_VERSION = '0.8.28';

/**
 * Set SOLCJS=1 to compile with the solc npm package (WebAssembly) instead of downloading
 * a native compiler. Useful offline or behind a proxy that blocks binaries.soliditylang.org.
 */
if (process.env.SOLCJS === '1') {
  subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args: { solcVersion: string }, _hre, runSuper) => {
    if (args.solcVersion !== SOLC_VERSION) return runSuper();
    const compilerPath = require.resolve('solc/soljson.js', { paths: [__dirname, path.join(__dirname, '..')] });
    return { compilerPath, isSolcJs: true, version: args.solcVersion, longVersion: SOLC_VERSION };
  });
}

const config: HardhatUserConfig = {
  solidity: {
    version: SOLC_VERSION,
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun' },
  },
  typechain: { outDir: 'typechain-types', target: 'ethers-v6' },
  networks: {
    hardhat: {},
    ...(process.env.RPC_URL && process.env.DEPLOYER_KEY
      ? { target: { url: process.env.RPC_URL, accounts: [process.env.DEPLOYER_KEY] } }
      : {}),
  },
};

export default config;
