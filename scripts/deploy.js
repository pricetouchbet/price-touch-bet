// Usage: BET_CONFIG=bet.config.json npx hardhat run scripts/deploy.js --network baseSepolia
const hre = require("hardhat");
const { ethers } = hre;
const { loadConfig, buildParams } = require("../lib/config");

async function main() {
  const { file, cfg } = loadConfig();
  const [deployer] = await ethers.getSigners();
  const { params, feedDescription, feedDecimals, tokenDecimals } = await buildParams(ethers, cfg);

  const now = Math.floor(Date.now() / 1000);
  if (params.fundingDeadline <= now) throw new Error("fundingDeadline is in the past");
  if (params.fundingDeadline >= params.betEnd) throw new Error("fundingDeadline must be before betEnd");

  console.log(`Config      : ${file}`);
  console.log(`Network     : ${hre.network.name}`);
  console.log(`Deployer    : ${deployer.address}`);
  console.log(`Feed        : ${params.feed} (${feedDescription}, ${feedDecimals} decimals)`);
  console.log(`Condition   : price ${params.direction === 0 ? "<=" : ">="} ${cfg.threshold}`);
  console.log(`Window      : ${cfg.betStart} -> ${cfg.betEnd}`);
  console.log(`Touch side  : ${params.touchSide} stakes ${cfg.touchStake}`);
  console.log(`NoTouch side: ${params.noTouchSide} stakes ${cfg.noTouchStake}`);
  console.log(`Token       : ${params.token} (${tokenDecimals} decimals)`);
  console.log(`Tip address : ${params.tipRecipient === ethers.ZeroAddress ? "none (tips disabled)" : params.tipRecipient}`);
  console.log(`Terms       : ${params.terms}`);

  const bet = await ethers.deployContract("PriceTouchBet", [params]);
  await bet.waitForDeployment();
  console.log(`\nDeployed PriceTouchBet at ${bet.target}`);
  console.log(`Verify: npx hardhat verify --network ${hre.network.name} ${bet.target} --constructor-args-path <args.js>`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
