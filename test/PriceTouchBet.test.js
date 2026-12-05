const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const DAY = 86400;
const USD = (n) => BigInt(n) * 10n ** 8n;   // feed decimals
const U = (n) => BigInt(n) * 10n ** 6n;     // token decimals

async function setup(opts = {}) {
  const [, touch, noTouch, rando, tipper, safe] = await ethers.getSigners();
  const Token = await ethers.getContractFactory(opts.noReturn ? "NoReturnToken" : "MockToken");
  const tok = await Token.deploy();
  const feed = await (await ethers.getContractFactory("MockFeed")).deploy();
  const now = await time.latest();
  const p = {
    token: tok.target,
    feed: feed.target,
    direction: opts.direction ?? 0,
    threshold: opts.threshold ?? USD(881),
    touchSide: touch.address,
    noTouchSide: noTouch.address,
    touchStake: opts.touchStake ?? U(1000),
    noTouchStake: opts.noTouchStake ?? U(1000),
    fundingDeadline: opts.fundingDeadline ?? now + DAY,
    betStart: opts.betStart ?? now,
    betEnd: now + 400 * DAY,
    tipRecipient: opts.noTip ? ethers.ZeroAddress : tipper.address,
    terms: "ETH/USD (Chainlink) <= $881 before 2028-01-02",
  };
  const bet = await (await ethers.getContractFactory("PriceTouchBet")).deploy(p);
  for (const [s, amt] of [[touch, p.touchStake], [noTouch, p.noTouchStake]]) {
    await tok.mint(s.address, amt * 2n);
    await tok.connect(s).approve(bet.target, amt * 2n);
  }
  return { touch, noTouch, rando, tipper, safe, tok, feed, bet, now, p };
}
// Activates the bet and returns the activation timestamp (start of the counting window).
async function activate(c) {
  await c.bet.connect(c.touch).fund();
  await c.bet.connect(c.noTouch).fund();
  c.at = Number(await c.bet.activatedAt());
  return c.at;
}

describe("PriceTouchBet", () => {
  it("stores terms and activates after both fund", async () => {
    const c = await setup();
    expect(await c.bet.terms()).to.contain("881");
    await c.bet.connect(c.touch).fund();
    expect(await c.bet.state()).to.equal(0n);
    expect(await c.bet.windowStart()).to.equal(0n);
    await expect(c.bet.connect(c.touch).fund()).to.be.revertedWithCustomError(c.bet, "AlreadyFunded");
    await c.bet.connect(c.noTouch).fund();
    expect(await c.bet.state()).to.equal(1n);
    expect(await c.bet.activatedAt()).to.equal(BigInt(await time.latest()));
  });

  it("only the two parties can fund", async () => {
    const c = await setup();
    await expect(c.bet.connect(c.rando).fund()).to.be.revertedWithCustomError(c.bet, "NotParty");
  });

  it("constructor rejects a funding deadline in the past or at/after betEnd", async () => {
    const now = await time.latest();
    await expect(setup({ fundingDeadline: now - 1 })).to.be.revertedWith("funding deadline");
    await expect(setup({ fundingDeadline: now + 400 * DAY + 10 })).to.be.revertedWith("funding deadline");
  });

  it("touch (Below): anyone proves, winner claims with 0.1% tip", async () => {
    const c = await setup();
    await activate(c);
    await c.feed.set(5, USD(900), c.at + 100);
    await expect(c.bet.connect(c.rando).settleTouch(5)).to.be.revertedWithCustomError(c.bet, "ThresholdNotCrossed");
    await c.feed.set(6, USD(881), c.at + 200); // equal counts as touch
    await c.bet.connect(c.rando).settleTouch(6);
    expect(await c.bet.winner()).to.equal(c.touch.address);
    await expect(c.bet.connect(c.noTouch).claim(0)).to.be.revertedWithCustomError(c.bet, "NotWinner");
    const before = await c.tok.balanceOf(c.touch.address);
    await c.bet.connect(c.touch).claim(10);
    expect(await c.tok.balanceOf(c.tipper.address)).to.equal(U(2)); // 0.1% of 2000
    expect((await c.tok.balanceOf(c.touch.address)) - before).to.equal(U(1998));
    await expect(c.bet.connect(c.touch).claim(0)).to.be.revertedWithCustomError(c.bet, "AlreadyClaimed");
  });

  it("winner can claim to another address (claimTo)", async () => {
    const c = await setup();
    await activate(c);
    await c.feed.set(1, USD(500), c.at + 10);
    await c.bet.settleTouch(1);
    await expect(c.bet.connect(c.touch).claimTo(ethers.ZeroAddress, 0)).to.be.revertedWithCustomError(c.bet, "ZeroAddress");
    await expect(c.bet.connect(c.rando).claimTo(c.rando.address, 0)).to.be.revertedWithCustomError(c.bet, "NotWinner");
    await c.bet.connect(c.touch).claimTo(c.safe.address, 0);
    expect(await c.tok.balanceOf(c.safe.address)).to.equal(U(2000));
  });

  it("tip is optional: 0 tip pays full pot", async () => {
    const c = await setup();
    await activate(c);
    await c.feed.set(1, USD(500), c.at + 10);
    await c.bet.settleTouch(1);
    const before = await c.tok.balanceOf(c.touch.address);
    await c.bet.connect(c.touch).claim(0);
    expect((await c.tok.balanceOf(c.touch.address)) - before).to.equal(U(2000));
    expect(await c.tok.balanceOf(c.tipper.address)).to.equal(0n);
  });

  it("tip capped at 1% and disabled when no recipient", async () => {
    const c = await setup({ noTip: true });
    await activate(c);
    await c.feed.set(1, USD(500), c.at + 10);
    await c.bet.settleTouch(1);
    await expect(c.bet.connect(c.touch).claim(101)).to.be.revertedWithCustomError(c.bet, "TipTooHigh");
    const before = await c.tok.balanceOf(c.touch.address);
    await c.bet.connect(c.touch).claim(100);
    expect((await c.tok.balanceOf(c.touch.address)) - before).to.equal(U(2000)); // no recipient -> no tip
  });

  it("Above direction works", async () => {
    const c = await setup({ direction: 1, threshold: USD(5000) });
    await activate(c);
    await c.feed.set(1, USD(4999), c.at + 10);
    await expect(c.bet.settleTouch(1)).to.be.revertedWithCustomError(c.bet, "ThresholdNotCrossed");
    await c.feed.set(2, USD(5001), c.at + 20);
    await c.bet.settleTouch(2);
    expect(await c.bet.winner()).to.equal(c.touch.address);
  });

  it("rejects rounds outside the window", async () => {
    const c = await setup();
    await activate(c);
    await c.feed.set(7, USD(800), c.now - 10);
    await expect(c.bet.settleTouch(7)).to.be.revertedWithCustomError(c.bet, "RoundOutsideWindow");
    await c.feed.set(8, USD(800), c.now + 401 * DAY);
    await expect(c.bet.settleTouch(8)).to.be.revertedWithCustomError(c.bet, "RoundOutsideWindow");
  });

  it("a backdated betStart cannot make a past touch count", async () => {
    const now = await time.latest();
    const c = await setup({ betStart: now - 30 * DAY });
    await c.feed.set(1, USD(700), now - 10 * DAY); // touch long before deployment
    await activate(c);
    await expect(c.bet.settleTouch(1)).to.be.revertedWithCustomError(c.bet, "RoundOutsideWindow");
    expect(await c.bet.windowStart()).to.equal(BigInt(c.at));
  });

  it("a touch during the funding phase does not count (no free option for the 2nd funder)", async () => {
    const c = await setup();
    await c.bet.connect(c.noTouch).fund();
    await time.increase(3600);
    await c.feed.set(1, USD(700), (await time.latest()) - 60); // touch while waiting for funding
    await c.bet.connect(c.touch).fund();                       // touch side funds after seeing it
    await expect(c.bet.settleTouch(1)).to.be.revertedWithCustomError(c.bet, "RoundOutsideWindow");
  });

  it("late proof inside grace still wins for touchSide", async () => {
    const c = await setup();
    await activate(c);
    await time.increaseTo(c.now + 400 * DAY + 3 * DAY);
    await c.feed.set(9, USD(870), c.now + 399 * DAY);
    await c.bet.settleTouch(9);
    expect(await c.bet.winner()).to.equal(c.touch.address);
  });

  it("no touch: noTouchSide wins only after end + grace", async () => {
    const c = await setup();
    await activate(c);
    await time.increaseTo(c.now + 400 * DAY + 1);
    await expect(c.bet.settleNoTouch()).to.be.revertedWithCustomError(c.bet, "TooEarly");
    await time.increase(7 * DAY);
    await c.bet.settleNoTouch();
    const before = await c.tok.balanceOf(c.noTouch.address);
    await c.bet.connect(c.noTouch).claim(10);
    expect((await c.tok.balanceOf(c.noTouch.address)) - before).to.equal(U(1998));
    await c.feed.set(10, USD(800), c.at + 100);
    await expect(c.bet.settleTouch(10)).to.be.revertedWithCustomError(c.bet, "WrongState");
  });

  it("asymmetric stakes (odds)", async () => {
    const c = await setup({ touchStake: U(300), noTouchStake: U(1000) });
    await activate(c);
    expect(await c.bet.pot()).to.equal(U(1300));
    await c.feed.set(1, USD(800), c.at + 10);
    await c.bet.settleTouch(1);
    const before = await c.tok.balanceOf(c.touch.address);
    await c.bet.connect(c.touch).claim(0);
    expect((await c.tok.balanceOf(c.touch.address)) - before).to.equal(U(1300));
  });

  it("a funded party can withdraw any time before the other side funds", async () => {
    const c = await setup();
    const start = await c.tok.balanceOf(c.touch.address);
    await c.bet.connect(c.touch).fund();
    await expect(c.bet.connect(c.noTouch).refund()).to.be.revertedWithCustomError(c.bet, "NotFunded");
    await c.bet.connect(c.touch).refund();                     // before the deadline
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(start);
    expect(await c.bet.state()).to.equal(0n);                  // still open
    await c.bet.connect(c.touch).fund();                       // can fund again
    await c.bet.connect(c.noTouch).fund();
    expect(await c.bet.state()).to.equal(1n);
    await expect(c.bet.connect(c.touch).refund()).to.be.revertedWithCustomError(c.bet, "WrongState");
  });

  it("refund after the deadline cancels the bet; refundTo sends elsewhere", async () => {
    const c = await setup();
    await c.bet.connect(c.touch).fund();
    await time.increase(DAY + 1);
    await expect(c.bet.connect(c.noTouch).fund()).to.be.revertedWithCustomError(c.bet, "TooLate");
    await c.bet.connect(c.touch).refundTo(c.safe.address);
    expect(await c.tok.balanceOf(c.safe.address)).to.equal(U(1000));
    expect(await c.bet.state()).to.equal(3n);
  });

  it("mutual cancel: each side pulls its own stake", async () => {
    const c = await setup({ touchStake: U(300) });
    await activate(c);
    await c.bet.connect(c.touch).voteCancel();
    expect(await c.bet.state()).to.equal(1n);
    await expect(c.bet.connect(c.touch).withdrawCancelled(c.touch.address)).to.be.revertedWithCustomError(c.bet, "WrongState");
    await c.bet.connect(c.noTouch).voteCancel();
    expect(await c.bet.state()).to.equal(3n);
    await c.bet.connect(c.touch).withdrawCancelled(c.safe.address);
    expect(await c.tok.balanceOf(c.safe.address)).to.equal(U(300));
    await expect(c.bet.connect(c.touch).withdrawCancelled(c.safe.address)).to.be.revertedWithCustomError(c.bet, "AlreadyClaimed");
    const before = await c.tok.balanceOf(c.noTouch.address);
    await c.bet.connect(c.noTouch).withdrawCancelled(c.noTouch.address);
    expect((await c.tok.balanceOf(c.noTouch.address)) - before).to.equal(U(1000));
    expect(await c.tok.balanceOf(c.bet.target)).to.equal(0n);
  });

  it("works with USDT-style tokens (no return value)", async () => {
    const c = await setup({ noReturn: true });
    await activate(c);
    await c.feed.set(1, USD(800), c.at + 10);
    await c.bet.settleTouch(1);
    const before = await c.tok.balanceOf(c.touch.address);
    await c.bet.connect(c.touch).claim(10);
    expect((await c.tok.balanceOf(c.touch.address)) - before).to.equal(U(1998));
  });
});
