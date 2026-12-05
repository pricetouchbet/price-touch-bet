// Scans a Chainlink proxy feed backwards for a round whose answer crosses the
// threshold and whose updatedAt is inside [betStart, betEnd].
// Returns { roundId, answer, updatedAt } or null.

const PROXY_ABI = [
  "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)",
  "function getRoundData(uint80) view returns (uint80,int256,uint256,uint256,uint80)",
  "function phaseAggregators(uint16) view returns (address)",
];
const AGG_ABI = ["function latestRound() view returns (uint256)"];
const MASK = (1n << 64n) - 1n;

async function findTouch({ ethers, feedAddress, direction, threshold, betStart, betEnd, batch = 50, log = () => {} }) {
  const feed = new ethers.Contract(feedAddress, PROXY_ABI, ethers.provider);
  const crosses = (a) => (Number(direction) === 0 ? a <= threshold : a >= threshold);

  const latest = await feed.latestRoundData();
  let phase = BigInt(latest[0]) >> 64n;
  let agg = BigInt(latest[0]) & MASK;
  let scanned = 0;

  while (true) {
    while (agg > 0n) {
      const ids = [];
      for (let i = 0n; i < BigInt(batch) && agg - i > 0n; i++) ids.push((phase << 64n) | (agg - i));
      const rows = await Promise.all(ids.map((id) => feed.getRoundData(id).catch(() => null)));
      let reachedStart = false;
      for (const r of rows) {
        if (!r) continue;
        const [rid, answer, , updatedAt] = r;
        const t = BigInt(updatedAt);
        if (t === 0n) continue;
        if (t < BigInt(betStart)) { reachedStart = true; continue; }
        if (t > BigInt(betEnd)) continue;
        if (BigInt(answer) > 0n && crosses(BigInt(answer))) {
          return { roundId: BigInt(rid), answer: BigInt(answer), updatedAt: t };
        }
      }
      scanned += ids.length;
      if (scanned % (batch * 20) === 0) log(`scanned ${scanned} rounds...`);
      if (reachedStart) return null;
      agg -= BigInt(ids.length);
    }
    // move to previous phase (real Chainlink proxies only)
    if (phase <= 1n) return null;
    phase -= 1n;
    try {
      const aggAddr = await feed.phaseAggregators(Number(phase));
      agg = BigInt(await new ethers.Contract(aggAddr, AGG_ABI, ethers.provider).latestRound());
    } catch {
      return null;
    }
  }
}

module.exports = { findTouch };
