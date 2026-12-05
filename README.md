# PriceTouchBet

A minimal, owner-less escrow for **two-person** bets of the form
*"Will the price of X touch Y before date Z?"*, settled by a Chainlink price feed.

> Example: *"ETH will (not) see $881 before 2 January 2028."*

- **Exactly two parties.** They are fixed when the contract is deployed. Nobody else can join.
- **No owner, admin, fee, upgrade or registry.** Every pair deploys its own instance from its own wallet.
- **Oracle-settled.** Only values published by a Chainlink feed count. Exchange wicks do not.
- **Retroactive proof.** If the price touches the threshold at 3 a.m., anyone can prove it later with that Chainlink round id.
- **Only rounds after both sides funded count.** The counting window is `[max(betStart, activatedAt), betEnd]`. A backdated
  `betStart` can't turn a past touch into a win, and the second funder can't wait to see the result before funding.
- **Your deposit is never stuck waiting.** Until the other side funds, a funded party can withdraw at any time.
- **Pull-based payouts to any address.** Winners and cancelled parties withdraw themselves, optionally to another address.
- **Optional tip.** The winner may leave a tip of 0–1% (suggested 0.1%) to an address chosen at deployment. Leave the address empty and tipping is disabled. There is no mandatory fee.

⚠️ **Unaudited code. Use testnets first.** You are solely responsible for complying with the laws of your
jurisdiction. In many countries (including Türkiye) wagering for money outside licensed operators is illegal.
This repository is published as open-source software for research and education. It is not a betting service.

---

## How it works

```
deploy ──► Funding ──(both fund)──► Active ──(touch proven)────────────► Settled ──► winner claim / claimTo
              │                       │ ──(betEnd + 7 days, no proof)──► Settled
              │                       └─(both vote cancel)──► Cancelled ──► each withdrawCancelled(to)
              └─ refund() any time before the other side funds
```

| Function | Who | When |
|---|---|---|
| `fund()` | each party | before `fundingDeadline` |
| `refund()` / `refundTo(to)` | a party that funded | any time while the other side has not funded |
| `voteCancel()` | each party | while Active; when both vote, the bet is Cancelled |
| `withdrawCancelled(to)` | each party | after a mutual cancel; pulls your own stake |
| `settleTouch(roundId)` | anyone | a Chainlink round in `[windowStart(), betEnd]` crosses the threshold |
| `settleNoTouch()` | anyone | after `betEnd + 7 days` with no proven touch |
| `claim(tipBps)` / `claimTo(to, tipBps)` | winner | after settlement; `tipBps` from 0 to 100 (10 = 0.1%) |

`windowStart()` = `max(betStart, activatedAt)`, where `activatedAt` is the block time when the second side funded.
The constructor requires `now < fundingDeadline < betEnd`.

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
npm test                      # 19 tests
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

When you open a bet, the UI checks before you fund:
- **Contract code:** the on-chain runtime code must equal this repo's compiled `PriceTouchBet` (immutable slots masked).
  Otherwise it refuses to act. Bets deployed with an older version of the contract will show as unverified.
- **Feed and token:** they must be in the built-in preset list for the connected network. A feed's `description()`
  is read from the feed itself and can be faked, so for any other address you must tick "I verified these addresses".

### Option B — scripts
```bash
npm run deploy -- --network baseSepolia                   # reads bet.config.json
BET=0x... npm run fund -- --network baseSepolia           # each party, with their own key
BET=0x... npm run find-touch -- --network baseSepolia     # read-only
BET=0x... ROUND=<id> npm run settle -- --network baseSepolia
BET=0x... TIP_BPS=10 npm run claim -- --network baseSepolia   # TIP_BPS optional, default 0; TO=0x... optional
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
- **The feed's published value is final.** A single faulty round, or a value clamped at the aggregator's
  `minAnswer`/`maxAnswer`, counts like any other. Say so in `terms`.
- **Tokens sent to the contract by mistake** (beyond the two stakes) cannot be recovered.
- **L2 sequencer downtime** is not checked. Historical rounds are still valid proofs.
- **Plain ERC-20s only.** Fee-on-transfer and rebasing tokens are not supported. USDC and USDT work.
- Not audited.

---

## Türkçe özet

İki kişilik, sahibi olmayan bir "fiyat X'e dokunur mu?" iddia kontratı. Sonucu Chainlink fiyat akışı belirler.
Her iki kişi kendi kontratını kendi cüzdanından kurar. Merkezi bir site, kayıt ya da komisyon yoktur.
Kazanan isterse %0–1 arası bahşiş bırakır (önerilen %0,1). Bahşiş adresi boş bırakılırsa bahşiş kapalıdır.

- Sadece **iki taraf da yatırdıktan sonra** yayınlanan Chainlink değerleri sayılır. Geçmişe ayarlanmış bir başlangıç tarihi işe yaramaz.
- Karşı taraf yatırana kadar paranı **istediğin an geri çekebilirsin**.
- Kazanan ve iptalde taraflar parayı kendileri çeker, istersen başka bir adrese.
- Arayüz, açılan adresteki kodun bu repodaki kontratla birebir aynı olduğunu ve akış/token adresinin hazır listede olduğunu kontrol eder.

Arayüz `docs/` klasöründe ve GitHub Pages üzerinden açılır. Yerelde açmak için `npm install && npm run ui` çalıştır, ardından MetaMask ile `http://localhost:8080` adresine git.

**Uyarı:** Kod denetlenmemiştir. Önce testnet'te dene. Türkiye'de lisanssız bahis 7258 sayılı Kanun kapsamında
yasaktır. Bu depo yazılım olarak paylaşılmıştır, bahis hizmeti değildir. Kullanımdan doğan hukuki sorumluluk
kullanıcıya aittir.

## License

MIT
