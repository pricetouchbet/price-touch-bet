const fs = require("fs");
const path = require("path");

const ERC20_ABI = [
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
];
const FEED_ABI = [
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
  "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)",
];

function loadConfig() {
  const file = process.env.BET_CONFIG || "bet.config.json";
  const cfg = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
  return { file, cfg };
}

const toUnix = (iso) => {
  const t = Math.floor(new Date(iso).getTime() / 1000);
  if (!Number.isFinite(t)) throw new Error(`Invalid date: ${iso}`);
  return t;
};

// Turns the human-readable config into contract Params (fetching decimals on-chain).
async function buildParams(ethers, cfg) {
  const token = new ethers.Contract(cfg.token, ERC20_ABI, ethers.provider);
  const feed = new ethers.Contract(cfg.feed, FEED_ABI, ethers.provider);
  const [tDec, fDec, desc] = await Promise.all([token.decimals(), feed.decimals(), feed.description()]);

  const direction = { below: 0, above: 1 }[String(cfg.direction).toLowerCase()];
  if (direction === undefined) throw new Error('direction must be "below" or "above"');
  if (cfg.expectedFeedDescription && desc !== cfg.expectedFeedDescription) {
    throw new Error(`Feed description is "${desc}", expected "${cfg.expectedFeedDescription}". Wrong feed address?`);
  }

  return {
    feedDescription: desc,
    tokenDecimals: Number(tDec),
    feedDecimals: Number(fDec),
    params: {
      token: cfg.token,
      feed: cfg.feed,
      direction,
      threshold: ethers.parseUnits(String(cfg.threshold), fDec),
      touchSide: ethers.getAddress(cfg.touchSide),
      noTouchSide: ethers.getAddress(cfg.noTouchSide),
      touchStake: ethers.parseUnits(String(cfg.touchStake), tDec),
      noTouchStake: ethers.parseUnits(String(cfg.noTouchStake), tDec),
      fundingDeadline: toUnix(cfg.fundingDeadline),
      betStart: toUnix(cfg.betStart),
      betEnd: toUnix(cfg.betEnd),
      tipRecipient: cfg.tipRecipient ? ethers.getAddress(cfg.tipRecipient) : ethers.ZeroAddress,
      terms: cfg.terms || "",
    },
  };
}

module.exports = { loadConfig, buildParams, ERC20_ABI, FEED_ABI };
