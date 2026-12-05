const { expect } = require("chai");
const { ethers } = require("hardhat");
const { findTouch } = require("../lib/findTouch");

describe("findTouch", () => {
  it("finds a crossing round inside the window and ignores others", async () => {
    const feed = await (await ethers.getContractFactory("MockFeed")).deploy();
    const t0 = 1_700_000_000;
    for (let i = 1; i <= 120; i++) await feed.set(i, BigInt(1500 - i) * 10n ** 8n, t0 + i * 3600);
    await feed.set(30, 850n * 10n ** 8n, t0 + 30 * 3600);   // touch
    await feed.set(5, 700n * 10n ** 8n, t0 + 5 * 3600);     // before window
    const base = { ethers, feedAddress: feed.target, direction: 0, threshold: 881n * 10n ** 8n, batch: 25 };
    const hit = await findTouch({ ...base, betStart: t0 + 10 * 3600, betEnd: t0 + 200 * 3600 });
    expect(hit.roundId).to.equal(30n);
    const miss = await findTouch({ ...base, betStart: t0 + 40 * 3600, betEnd: t0 + 200 * 3600 });
    expect(miss).to.equal(null);
  });
});
