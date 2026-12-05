// Usage: BET=0x... [TIP_BPS=10] [TO=0x...] npx hardhat run scripts/claim.js --network base
// TO is optional: send the pot to another address (default: your own).
// TIP_BPS is optional: 0 = no tip (default), 10 = 0.1% (suggested), max 100 = 1%.
const { ethers } = require("hardhat");

async function main() {
  const bet = await ethers.getContractAt("PriceTouchBet", process.env.BET);
  const tipBps = BigInt(process.env.TIP_BPS || 0);
  const to = process.env.TO ? ethers.getAddress(process.env.TO) : null;
  await (await (to ? bet.claimTo(to, tipBps) : bet.claim(tipBps))).wait();
  console.log(`Claimed${to ? " to " + to : ""} with tip ${Number(tipBps) / 100}%`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
