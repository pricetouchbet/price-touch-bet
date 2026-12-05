// Touch:    BET=0x... ROUND=<roundId> npx hardhat run scripts/settle.js --network base
// No touch: BET=0x...                 npx hardhat run scripts/settle.js --network base  (after betEnd + 7 days)
const { ethers } = require("hardhat");

async function main() {
  const bet = await ethers.getContractAt("PriceTouchBet", process.env.BET);
  const tx = process.env.ROUND ? await bet.settleTouch(BigInt(process.env.ROUND)) : await bet.settleNoTouch();
  await tx.wait();
  console.log(`Settled. Winner: ${await bet.winner()} — the winner can now run scripts/claim.js`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
