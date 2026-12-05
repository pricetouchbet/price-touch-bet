// Usage: BET=0x... [TIP_BPS=10] npx hardhat run scripts/claim.js --network base
// TIP_BPS is optional: 0 = no tip (default), 10 = 0.1% (suggested), max 100 = 1%.
const { ethers } = require("hardhat");

async function main() {
  const bet = await ethers.getContractAt("PriceTouchBet", process.env.BET);
  const tipBps = BigInt(process.env.TIP_BPS || 0);
  await (await bet.claim(tipBps)).wait();
  console.log(`Claimed with tip ${Number(tipBps) / 100}%`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
