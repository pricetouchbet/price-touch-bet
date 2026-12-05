const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const DAY = 86400;
const USD = (n) => BigInt(n) * 10n ** 8n;   // feed decimals
const U = (n) => BigInt(n) * 10n ** 6n;     // token decimals

async function setup(opts = {}) {
  const [, touch, noTouch, rando, tipper] = await ethers.getSigners();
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
    fundingDeadline: now + DAY,
    betStart: now,
    betEnd: now + 400 * DAY,
    tipRecipient: opts.noTip ? ethers.ZeroAddress : tipper.address,
    terms: "ETH/USD (Chainlink) <= $881 before 2028-01-02",
  };
  const bet = await (await ethers.getContractFactory("PriceTouchBet")).deploy(p);
  for (const [s, amt] of [[touch, p.touchStake], [noTouch, p.noTouchStake]]) {
    await tok.mint(s.address, amt);
    await tok.connect(s).approve(bet.target, amt);
  }
  return { touch, noTouch, rando, tipper, tok, feed, bet, now, p };
}
async function activate(c) {
  await c.bet.connect(c.touch).fund();
  await c.bet.connect(c.noTouch).fund();
}

describe("PriceTouchBet", () => {
  it("stores terms and activates after both fund", async () => {
    const c = await setup();
    expect(await c.bet.terms()).to.contain("881");
    await c.bet.connect(c.touch).fund();
    expect(await c.bet.state()).to.equal(0n);
    await expect(c.bet.connect(c.touch).fund()).to.be.revertedWithCustomError(c.bet, "AlreadyFunded");
    await c.bet.connect(c.noTouch).fund();
    expect(await c.bet.state()).to.equal(1n);
  });

  it("only the two parties can fund", async () => {
    const c = await setup();
    await expect(c.bet.connect(c.rando).fund()).to.be.revertedWithCustomError(c.bet, "NotParty");
  });

  it("touch (Below): anyone proves, winner claims with 0.1% tip", async () => {
    const c = await setup();
    await activate(c);
    await c.feed.set(5, USD(900), c.now + 100);
    await expect(c.bet.connect(c.rando).settleTouch(5)).to.be.revertedWithCustomError(c.bet, "ThresholdNotCrossed");
    await c.feed.set(6, USD(881), c.now + 200); // equal counts as touch
    await c.bet.connect(c.rando).settleTouch(6);
    expect(await c.bet.winner()).to.equal(c.touch.address);
    await expect(c.bet.connect(c.noTouch).claim(0)).to.be.revertedWithCustomError(c.bet, "NotWinner");
    await c.bet.connect(c.touch).claim(10);
    expect(await c.tok.balanceOf(c.tipper.address)).to.equal(U(2)); // 0.1% of 2000
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(U(1998));
    await expect(c.bet.connect(c.touch).claim(0)).to.be.revertedWithCustomError(c.bet, "AlreadyClaimed");
  });

  it("tip is optional: 0 tip pays full pot", async () => {
    const c = await setup();
    await activate(c);
    await c.feed.set(1, USD(500), c.now + 10);
    await c.bet.settleTouch(1);
    await c.bet.connect(c.touch).claim(0);
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(U(2000));
    expect(await c.tok.balanceOf(c.tipper.address)).to.equal(0n);
  });

  it("tip capped at 1% and disabled when no recipient", async () => {
    const c = await setup({ noTip: true });
    await activate(c);
    await c.feed.set(1, USD(500), c.now + 10);
    await c.bet.settleTouch(1);
    await expect(c.bet.connect(c.touch).claim(101)).to.be.revertedWithCustomError(c.bet, "TipTooHigh");
    await c.bet.connect(c.touch).claim(100);
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(U(2000)); // no recipient -> no tip
  });

  it("Above direction works", async () => {
    const c = await setup({ direction: 1, threshold: USD(5000) });
    await activate(c);
    await c.feed.set(1, USD(4999), c.now + 10);
    await expect(c.bet.settleTouch(1)).to.be.revertedWithCustomError(c.bet, "ThresholdNotCrossed");
    await c.feed.set(2, USD(5001), c.now + 20);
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
    await c.bet.connect(c.noTouch).claim(10);
    expect(await c.tok.balanceOf(c.noTouch.address)).to.equal(U(1998));
    await c.feed.set(10, USD(800), c.now + 100);
    await expect(c.bet.settleTouch(10)).to.be.revertedWithCustomError(c.bet, "WrongState");
  });

  it("asymmetric stakes (odds)", async () => {
    const c = await setup({ touchStake: U(300), noTouchStake: U(1000) });
    await activate(c);
    expect(await c.bet.pot()).to.equal(U(1300));
    await c.feed.set(1, USD(800), c.now + 10);
    await c.bet.settleTouch(1);
    await c.bet.connect(c.touch).claim(0);
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(U(1300));
  });

  it("refund if the other side never funds", async () => {
    const c = await setup();
    await c.bet.connect(c.touch).fund();
    await expect(c.bet.connect(c.touch).refund()).to.be.revertedWithCustomError(c.bet, "TooEarly");
    await time.increase(DAY + 1);
    await expect(c.bet.connect(c.noTouch).fund()).to.be.revertedWithCustomError(c.bet, "TooLate");
    await c.bet.connect(c.touch).refund();
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(U(1000));
    expect(await c.bet.state()).to.equal(3n);
  });

  it("mutual cancel returns each stake", async () => {
    const c = await setup({ touchStake: U(300) });
    await activate(c);
    await c.bet.connect(c.touch).voteCancel();
    expect(await c.bet.state()).to.equal(1n);
    await c.bet.connect(c.noTouch).voteCancel();
    expect(await c.bet.state()).to.equal(3n);
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(U(300));
    expect(await c.tok.balanceOf(c.noTouch.address)).to.equal(U(1000));
  });

  it("works with USDT-style tokens (no return value)", async () => {
    const c = await setup({ noReturn: true });
    await activate(c);
    await c.feed.set(1, USD(800), c.now + 10);
    await c.bet.settleTouch(1);
    await c.bet.connect(c.touch).claim(10);
    expect(await c.tok.balanceOf(c.touch.address)).to.equal(U(1998));
  });
});
