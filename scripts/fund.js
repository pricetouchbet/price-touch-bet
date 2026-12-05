// Usage: BET=0x... npx hardhat run scripts/fund.js --network base
const { ethers } = require("hardhat");
const { ERC20_ABI } = require("../lib/config");

async function main() {
  const [me] = await ethers.getSigners();
  const bet = await ethers.getContractAt("PriceTouchBet", process.env.BET);
  const amount = await bet.stakeOf(me.address);
  if (amount === 0n) throw new Error(`${me.address} is not a party of this bet`);
  const token = new ethers.Contract(await bet.token(), ERC20_ABI, me);
  if ((await token.allowance(me.address, bet.target)) < amount) {
    console.log(`Approving ${amount} ...`);
    await (await token.approve(bet.target, amount)).wait();
  }
  console.log("Funding ...");
  await (await bet.fund()).wait();
  console.log(`Done. State: ${["Funding", "Active", "Settled", "Cancelled"][Number(await bet.state())]}`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
