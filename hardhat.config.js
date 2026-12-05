require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const PK = process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [];
const net = (url) => (url ? { url, accounts: PK } : undefined);

const networks = {};
for (const [name, env] of Object.entries({
  baseSepolia: "BASE_SEPOLIA_RPC_URL",
  base: "BASE_RPC_URL",
  arbitrum: "ARBITRUM_RPC_URL",
  mainnet: "MAINNET_RPC_URL",
})) {
  const cfg = net(process.env[env]);
  if (cfg) networks[name] = cfg;
}

module.exports = {
  solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris" } },
  networks,
  etherscan: { apiKey: process.env.ETHERSCAN_API_KEY || "" },
};
