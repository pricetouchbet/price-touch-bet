// Usage: BET=0x... npx hardhat run scripts/find-touch.js --network base
// Read-only: looks for a Chainlink round that proves a touch.
const { ethers } = require("hardhat");
const { findTouch } = require("../lib/findTouch");

async function main() {
  const bet = await ethers.getContractAt("PriceTouchBet", process.env.BET);
  const res = await findTouch({
    ethers,
    feedAddress: await bet.feed(),
    direction: await bet.direction(),
    threshold: await bet.threshold(),
    betStart: await bet.betStart(),
    betEnd: await bet.betEnd(),
    log: console.log,
  });
  if (!res) return console.log("No touching round found (yet).");
  console.log(`Touch found! roundId=${res.roundId} answer=${res.answer} updatedAt=${new Date(Number(res.updatedAt) * 1000).toISOString()}`);
  console.log(`Settle: BET=${bet.target} ROUND=${res.roundId} npx hardhat run scripts/settle.js --network <net>`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
