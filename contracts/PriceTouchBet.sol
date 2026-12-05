// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title PriceTouchBet
 * @notice A single, immutable, two-party "will the price touch X before date Y?" escrow.
 *
 *  - Exactly two parties, fixed at deployment. Nobody else can join, and there is
 *    no owner, admin, fee or upgrade path.
 *  - Each pair deploys its OWN instance. There is intentionally no factory or registry.
 *  - Outcome is decided only by a Chainlink price feed:
 *      Direction.Below -> "touch" if some published answer <= threshold
 *      Direction.Above -> "touch" if some published answer >= threshold
 *  - A touch is proven retroactively: anyone may submit the Chainlink round id
 *    whose answer crossed the threshold and whose updatedAt lies inside
 *    [max(betStart, activatedAt), betEnd]. Rounds published before BOTH sides
 *    funded never count, so neither side can fund (or not) after already
 *    knowing the result, and a deployer cannot backdate betStart to a past touch.
 *  - While waiting for the other side, a funded party may withdraw at any time.
 *  - If no touch is proven by betEnd + CLAIM_GRACE, the pot goes to the
 *    "no touch" side.
 *  - Settlement only records the winner. The winner then calls claim / claimTo:
 *    an OPTIONAL tip of 0..MAX_TIP_BPS basis points (suggested: 10 = 0.1%) can be
 *    sent to `tipRecipient`. There is no mandatory fee. If tipRecipient is the
 *    zero address, tipping is disabled entirely.
 *  - All payouts are pull-based and may be sent to any address the entitled
 *    party chooses (protects against a blocklisted/unusable own address).
 *
 *  IMPORTANT: "touch" means a value published by the Chainlink feed, not an
 *  exchange wick. Both parties must agree to that definition (see `terms`).
 */

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface AggregatorV3Interface {
    function decimals() external view returns (uint8);
    function description() external view returns (string memory);
    function getRoundData(uint80 roundId)
        external
        view
        returns (uint80 roundId_, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

contract PriceTouchBet {
    enum State { Funding, Active, Settled, Cancelled }
    enum Direction { Below, Above }

    uint256 public constant CLAIM_GRACE = 7 days;
    uint256 public constant SUGGESTED_TIP_BPS = 10;  // 0.1% — suggestion only
    uint256 public constant MAX_TIP_BPS = 100;       // winner can tip at most 1%

    IERC20 public immutable token;
    AggregatorV3Interface public immutable feed;
    Direction public immutable direction;
    int256 public immutable threshold;          // in feed decimals (ETH/USD: 8 -> $881 = 881e8)
    address public immutable touchSide;         // wins if the price touches the threshold
    address public immutable noTouchSide;       // wins if it does not
    uint256 public immutable touchStake;        // amount touchSide deposits
    uint256 public immutable noTouchStake;      // amount noTouchSide deposits (may differ -> odds)
    uint256 public immutable fundingDeadline;
    uint256 public immutable betStart;
    uint256 public immutable betEnd;
    address public immutable tipRecipient;      // optional; zero address disables tips
    string public terms;                        // human-readable terms both sides agree to

    State public state;
    address public winner;
    bool public claimed;
    uint256 public activatedAt;                 // block time when the second side funded
    mapping(address => bool) public funded;
    mapping(address => bool) public cancelVote;
    mapping(address => bool) public cancelWithdrawn;

    event Funded(address indexed who, uint256 amount);
    event Activated(uint256 activatedAt);
    event Refunded(address indexed who, address to, uint256 amount);
    event CancelVoted(address indexed who);
    event Cancelled();
    event SettledTouch(uint80 indexed roundId, int256 price, uint256 updatedAt, address winner, uint256 payout);
    event SettledNoTouch(address winner, uint256 payout);
    event Claimed(address indexed winner, address to, uint256 amount, uint256 tip);

    error NotParty();
    error WrongState();
    error AlreadyFunded();
    error NotFunded();
    error TooLate();
    error TooEarly();
    error BadRound();
    error RoundOutsideWindow();
    error ThresholdNotCrossed();
    error TransferFailed();
    error NotWinner();
    error AlreadyClaimed();
    error TipTooHigh();
    error ZeroAddress();

    modifier onlyParty() {
        if (msg.sender != touchSide && msg.sender != noTouchSide) revert NotParty();
        _;
    }

    struct Params {
        address token;
        address feed;
        Direction direction;
        int256 threshold;
        address touchSide;
        address noTouchSide;
        uint256 touchStake;
        uint256 noTouchStake;
        uint256 fundingDeadline;
        uint256 betStart;
        uint256 betEnd;
        address tipRecipient;
        string terms;
    }

    constructor(Params memory p) {
        require(p.token != address(0) && p.feed != address(0), "zero addr");
        require(p.touchSide != address(0) && p.noTouchSide != address(0) && p.touchSide != p.noTouchSide, "parties");
        require(p.threshold > 0 && p.touchStake > 0 && p.noTouchStake > 0, "values");
        require(p.betStart < p.betEnd, "times");
        require(p.fundingDeadline > block.timestamp && p.fundingDeadline < p.betEnd, "funding deadline");
        token = IERC20(p.token);
        feed = AggregatorV3Interface(p.feed);
        direction = p.direction;
        threshold = p.threshold;
        touchSide = p.touchSide;
        noTouchSide = p.noTouchSide;
        touchStake = p.touchStake;
        noTouchStake = p.noTouchStake;
        fundingDeadline = p.fundingDeadline;
        betStart = p.betStart;
        betEnd = p.betEnd;
        tipRecipient = p.tipRecipient;
        terms = p.terms;
    }

    // ------------------------------------------------------------ funding

    function stakeOf(address who) public view returns (uint256) {
        if (who == touchSide) return touchStake;
        if (who == noTouchSide) return noTouchStake;
        return 0;
    }

    function pot() public view returns (uint256) {
        return touchStake + noTouchStake;
    }

    /// @notice First Chainlink timestamp that counts as a touch: max(betStart, activatedAt).
    ///         Zero while the bet is not active yet.
    function windowStart() public view returns (uint256) {
        if (activatedAt == 0) return 0;
        return betStart > activatedAt ? betStart : activatedAt;
    }

    function fund() external onlyParty {
        if (state != State.Funding) revert WrongState();
        if (block.timestamp > fundingDeadline) revert TooLate();
        if (funded[msg.sender]) revert AlreadyFunded();

        funded[msg.sender] = true;
        uint256 amount = stakeOf(msg.sender);
        _safeTransferFrom(msg.sender, address(this), amount);
        emit Funded(msg.sender, amount);

        if (funded[touchSide] && funded[noTouchSide]) {
            state = State.Active;
            activatedAt = block.timestamp;
            emit Activated(block.timestamp);
        }
    }

    /// @notice Withdraw your own deposit while the other side has not funded yet.
    ///         Allowed at any time during Funding — your money is never locked waiting
    ///         for a counterparty that may never show up.
    function refund() external {
        refundTo(msg.sender);
    }

    function refundTo(address to) public onlyParty {
        if (state != State.Funding) revert WrongState();
        if (!funded[msg.sender]) revert NotFunded();
        if (to == address(0)) revert ZeroAddress();

        funded[msg.sender] = false;
        if (block.timestamp > fundingDeadline && !funded[touchSide] && !funded[noTouchSide]) {
            state = State.Cancelled;
            emit Cancelled();
        }
        uint256 amount = stakeOf(msg.sender);
        _safeTransfer(to, amount);
        emit Refunded(msg.sender, to, amount);
    }

    /// @notice Both parties can agree to call the bet off at any time before settlement.
    ///         Once both have voted, each side withdraws its own stake (pull-based).
    function voteCancel() external onlyParty {
        if (state != State.Active) revert WrongState();
        cancelVote[msg.sender] = true;
        emit CancelVoted(msg.sender);

        if (cancelVote[touchSide] && cancelVote[noTouchSide]) {
            state = State.Cancelled;
            emit Cancelled();
        }
    }

    /// @notice After a mutual cancel, each party withdraws its own stake to `to`.
    function withdrawCancelled(address to) external onlyParty {
        if (state != State.Cancelled || !cancelVote[touchSide] || !cancelVote[noTouchSide]) revert WrongState();
        if (cancelWithdrawn[msg.sender]) revert AlreadyClaimed();
        if (to == address(0)) revert ZeroAddress();

        cancelWithdrawn[msg.sender] = true;
        uint256 amount = stakeOf(msg.sender);
        _safeTransfer(to, amount);
        emit Refunded(msg.sender, to, amount);
    }

    // ------------------------------------------------------------ settlement

    /// @notice Prove a touch with a Chainlink round id (proxy id: phaseId << 64 | aggregatorRoundId).
    ///         Callable by anyone; the pot always goes to touchSide.
    function settleTouch(uint80 roundId) external {
        if (state != State.Active) revert WrongState();

        (uint80 rid, int256 price, , uint256 updatedAt, ) = feed.getRoundData(roundId);
        if (rid != roundId || updatedAt == 0 || price <= 0) revert BadRound();
        if (updatedAt < windowStart() || updatedAt > betEnd) revert RoundOutsideWindow();
        if (!crosses(price)) revert ThresholdNotCrossed();

        uint256 amount = pot();
        _settle(touchSide);
        emit SettledTouch(roundId, price, updatedAt, touchSide, amount);
    }

    /// @notice After betEnd + CLAIM_GRACE with no proven touch, the pot goes to noTouchSide.
    function settleNoTouch() external {
        if (state != State.Active) revert WrongState();
        if (block.timestamp <= betEnd + CLAIM_GRACE) revert TooEarly();

        uint256 amount = pot();
        _settle(noTouchSide);
        emit SettledNoTouch(noTouchSide, amount);
    }

    function crosses(int256 price) public view returns (bool) {
        return direction == Direction.Below ? price <= threshold : price >= threshold;
    }

    /// @notice Winner withdraws the pot to itself. `tipBps` is voluntary (0 = no tip, 10 = 0.1%).
    function claim(uint256 tipBps) external {
        claimTo(msg.sender, tipBps);
    }

    /// @notice Winner withdraws the pot to any address (e.g. if its own address is blocklisted).
    function claimTo(address to, uint256 tipBps) public {
        if (state != State.Settled) revert WrongState();
        if (msg.sender != winner) revert NotWinner();
        if (claimed) revert AlreadyClaimed();
        if (to == address(0)) revert ZeroAddress();
        if (tipBps > MAX_TIP_BPS) revert TipTooHigh();
        if (tipRecipient == address(0)) tipBps = 0;

        claimed = true;
        uint256 total = pot();
        uint256 tip = (total * tipBps) / 10_000;
        if (tip > 0) _safeTransfer(tipRecipient, tip);
        _safeTransfer(to, total - tip);
        emit Claimed(msg.sender, to, total - tip, tip);
    }

    // ------------------------------------------------------------ internals

    function _settle(address to) internal {
        state = State.Settled;
        winner = to;
    }

    // Works with tokens that return bool and with tokens that return nothing (e.g. USDT).
    function _safeTransfer(address to, uint256 amount) internal {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(address from, address to, uint256 amount) internal {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
