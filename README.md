# PriceTouchBet

A minimal, owner-less escrow for **two-person** bets of the form
*"Will the price of X touch Y before date Z?"*, settled by a Chainlink price feed.

> Example: *"ETH will (not) see $881 before 2 January 2028."*

- **Exactly two parties.** They are fixed when the contract is deployed. Nobody else can join.
- **No owner, admin, fee, upgrade or registry.** Every pair deploys its own instance from its own wallet.
- **Oracle-settled.** Only values published by a Chainlink feed count. Exchange wicks do not.
- **Retroactive proof.** If the price touches the threshold at 3 a.m., anyone can prove it later with that Chainlink round id.
- **Optional tip.** The winner may leave a tip of 0–1% (suggested 0.1%) to an address chosen at deployment. Leave the address empty and tipping is disabled. There is no mandatory fee.

⚠️ **Unaudited code. Use testnets first.** You are solely responsible for complying with the laws of your
jurisdiction. In many countries (including Türkiye) wagering for money outside licensed operators is illegal.
This repository is published as open-source software for research and education. It is not a betting service.

---

## How it works

```
deploy ──► Funding ──(both fund)──► Active ──(touch proven)────────────► Settled ──► winner claim(tip)
              │                       │ ──(betEnd + 7 days, no proof)──► Settled
              │                       └─(both vote cancel)──► Cancelled (stakes returned)
              └─(fundingDeadline passes)──► refund()
```

| Function | Who | When |
|---|---|---|
| `fund()` | each party | before `fundingDeadline` |
| `refund()` | a party that funded | after `fundingDeadline` if the other side never funded |
| `voteCancel()` | each party | while Active; when both vote, each gets its own stake back |
| `settleTouch(roundId)` | anyone | a Chainlink round in `[betStart, betEnd]` crosses the threshold |
| `settleNoTouch()` | anyone | after `betEnd + 7 days` with no proven touch |
| `claim(tipBps)` | winner | after settlement; `tipBps` from 0 to 100 (10 = 0.1%) |

`direction`: `Below` means the answer is `<= threshold`. `Above` means the answer is `>= threshold`.
Stakes may differ (for example 300 vs 1000) to express odds.

### Why the 7-day grace period?
A touch can be proven after the fact. The grace period gives the "touch" side time to submit proof for a touch
that happened right before `betEnd` before the "no touch" side can settle.

### Chainlink round ids
A proxy round id is `phaseId << 64 | aggregatorRoundId`. `scripts/find-touch.js` and the UI scan the feed's
history backwards, across phases, and find a qualifying round for you.

---

## Quick start

```bash
npm install
npm test                      # 14 tests
cp .env.example .env          # add PRIVATE_KEY + RPC url
cp bet.config.example.json bet.config.json   # fill in both party addresses
```

### Option A — temporary web UI (no backend)
The UI is a static page in `docs/`. It is served by GitHub Pages (Settings → Pages → Deploy from branch →
`main` / `/docs`). You can also run it locally:
```bash
npm run ui                    # serves ./docs on http://localhost:8080
```
Open it in a browser with MetaMask. The UI lets you create a bet, fund your stake, scan the Chainlink history
for a touch, settle and claim (with an optional tip). Everything runs in your browser against your own wallet.
Nothing is stored on a server. After changing the contract, run `npm run build:ui`.

### Option B — scripts
```bash
npm run deploy -- --network baseSepolia                   # reads bet.config.json
BET=0x... npm run fund -- --network baseSepolia           # each party, with their own key
BET=0x... npm run find-touch -- --network baseSepolia     # read-only
BET=0x... ROUND=<id> npm run settle -- --network baseSepolia
BET=0x... TIP_BPS=10 npm run claim -- --network baseSepolia   # TIP_BPS optional, default 0
```

### Feed and token presets
The UI and `bet.config.example.json` include common addresses (ETH/USD, BTC/USD, USDC) for Ethereum, Base,
Arbitrum, Sepolia and Base Sepolia. Before deploying, **always verify the feed on
[data.chain.link](https://data.chain.link)**. The deploy script and the UI read `description()` and
`decimals()` on-chain and show them. Set `expectedFeedDescription` in the config to make the script refuse a
mismatched feed.

---

## Known limitations

- **Feed granularity:** Chainlink publishes a new value on a deviation threshold or a heartbeat. Short wicks on
  exchanges may never appear on-chain. Write this into `terms`.
- **Feed deprecation:** if Chainlink retires the feed, proofs can't be made and the "no touch" side wins by
  default. Pick major, long-lived feeds.
- **L2 sequencer downtime** is not checked. Historical rounds are still valid proofs.
- **Plain ERC-20s only.** Fee-on-transfer and rebasing tokens are not supported. USDC and USDT work.
- Not audited.

---

## Türkçe özet

İki kişilik, sahibi olmayan bir "fiyat X'e dokunur mu?" iddia kontratı. Sonucu Chainlink fiyat akışı belirler.
Her iki kişi kendi kontratını kendi cüzdanından kurar. Merkezi bir site, kayıt ya da komisyon yoktur.
Kazanan isterse %0–1 arası bahşiş bırakır (önerilen %0,1). Bahşiş adresi boş bırakılırsa bahşiş kapalıdır.

Arayüz `docs/` klasöründe ve GitHub Pages üzerinden açılır. Yerelde açmak için `npm install && npm run ui` çalıştır, ardından MetaMask ile `http://localhost:8080` adresine git.

**Uyarı:** Kod denetlenmemiştir. Önce testnet'te dene. Türkiye'de lisanssız bahis 7258 sayılı Kanun kapsamında
yasaktır. Bu depo yazılım olarak paylaşılmıştır, bahis hizmeti değildir. Kullanımdan doğan hukuki sorumluluk
kullanıcıya aittir.

## License

MIT
