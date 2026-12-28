// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

import {IUniswapV2Router02, IUniswapV2Factory, IUniswapV2Pair} from "./interfaces/IUniswapV2.sol";
import {ITokenMessenger} from "./interfaces/ICCTP.sol";

/**
 * @title TreasuryRouter
 * @notice Recibe el tax desde SPCXMeme.sweepTax() y lo enruta a Hyperliquid:
 *           1. swap SPCXM → WETH → USDC via Uniswap V2
 *           2. depositForBurn vía Circle CCTP V2 → BridgeForwarder en Arbitrum
 *
 * @dev Seguridad:
 *      - nonReentrant en operaciones externas
 *      - Pausable (Safe pausa en emergencia)
 *      - Slippage protection: maxSlippageBps ceiling + caller-provided minUsdcOut
 *      - TWAP sanity check vs reserves drift en últimos N segundos
 *      - Only ETH path (SPCXM/WETH/USDC); rechaza otros tokens
 *      - rescueToken: Safe puede rescatar cualquier token (con timelock-like delay si quieres
 *        endurecerlo más; aquí inmediato porque Safe ya es 2/3 → buen trade-off para esta versión)
 */
contract TreasuryRouter is Ownable2Step, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    // -------- Constants --------

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant MAX_SLIPPAGE_CEILING_BPS = 1_500; // 15% hard cap on owner slippage param
    uint256 public constant MIN_SWEEP_USDC = 5_000_000;       // 5 USDC (matches Bridge2 floor)

    // -------- Immutables (set at deploy) --------

    address public immutable spcxToken;          // SPCXMeme
    address public immutable weth;
    address public immutable usdc;               // Ethereum native USDC
    address public immutable uniV2Router;
    address public immutable uniV2Pair;          // SPCXM/WETH pair (cached for TWAP)
    address public immutable cctpTokenMessenger; // CCTP V2 TokenMessenger on Eth
    uint32 public immutable destinationDomain;   // 3 = Arbitrum
    bytes32 public immutable destinationForwarder; // BridgeForwarder address on Arbitrum (left-padded)

    // -------- Config (owner-settable, Safe) --------

    uint16 public maxSlippageBps = 500;          // 5% default; owner can tighten
    uint256 public sweepThresholdUsdc = 5_000_000_000; // $5_000 USDC (6 decimals); skip if would yield less
    uint32 public twapMaxAgeSeconds = 1800;      // 30 min staleness window for TWAP sanity check
    address public keeper;                        // optional trusted relayer (immutable would be safer; setter allows rotation)

    // -------- TWAP state --------

    uint256 public lastObservationCumulative;
    uint32 public lastObservationTimestamp;

    // -------- Events --------

    event Swept(uint256 spcxIn, uint256 usdcOut, uint64 cctpNonce);
    event MaxSlippageSet(uint16 oldBps, uint16 newBps);
    event SweepThresholdSet(uint256 oldThreshold, uint256 newThreshold);
    event TwapMaxAgeSet(uint32 oldAge, uint32 newAge);
    event KeeperSet(address oldKeeper, address newKeeper);
    event Rescued(address indexed token, address indexed to, uint256 amount);
    event TwapObservation(uint256 cumulative, uint32 timestamp);

    // -------- Errors --------

    error InsufficientUsdcOut(uint256 got, uint256 minOut);
    error BelowSweepThreshold(uint256 estUsdc, uint256 threshold);
    error SlippageTooHigh(uint16 requested, uint16 ceiling);
    error TwapStale(uint32 age, uint32 maxAge);
    error TwapDivergence(uint256 spot, uint256 twap);
    error TwapNotBootstrapped();
    error TwapAlreadyBootstrapped();
    error TwapBootstrapNoLiquidity();
    error NoBalance();
    error ZeroAddress();
    error NotKeeper();

    modifier onlyKeeperOrOwner() {
        if (msg.sender != keeper && msg.sender != owner()) revert NotKeeper();
        _;
    }

    constructor(
        address _spcxToken,
        address _weth,
        address _usdc,
        address _uniV2Router,
        address _uniV2Pair,
        address _cctpTokenMessenger,
        uint32 _destinationDomain,
        bytes32 _destinationForwarder,
        address _owner
    ) Ownable(_owner) {
        if (
            _spcxToken == address(0) || _weth == address(0) || _usdc == address(0) ||
            _uniV2Router == address(0) || _uniV2Pair == address(0) ||
            _cctpTokenMessenger == address(0) || _destinationForwarder == bytes32(0) ||
            _owner == address(0)
        ) revert ZeroAddress();

        spcxToken = _spcxToken;
        weth = _weth;
        usdc = _usdc;
        uniV2Router = _uniV2Router;
        uniV2Pair = _uniV2Pair;
        cctpTokenMessenger = _cctpTokenMessenger;
        destinationDomain = _destinationDomain;
        destinationForwarder = _destinationForwarder;

        // TWAP observation is bootstrapped explicitly via bootstrapTwap() after liquidity is added.
        // At construction time the pair is empty (V2 cumulative + blockTimestampLast are both 0),
        // so any baseline we set here would force the first sweep to revert with TwapStale.
        // See the threat model for the full analysis.
    }

    // -------- Admin (Safe) --------

    function setMaxSlippageBps(uint16 newBps) external onlyOwner {
        if (newBps > MAX_SLIPPAGE_CEILING_BPS) revert SlippageTooHigh(newBps, MAX_SLIPPAGE_CEILING_BPS);
        emit MaxSlippageSet(maxSlippageBps, newBps);
        maxSlippageBps = newBps;
    }

    function setSweepThresholdUsdc(uint256 newThreshold) external onlyOwner {
        emit SweepThresholdSet(sweepThresholdUsdc, newThreshold);
        sweepThresholdUsdc = newThreshold;
    }

    function setTwapMaxAge(uint32 newAge) external onlyOwner {
        emit TwapMaxAgeSet(twapMaxAgeSeconds, newAge);
        twapMaxAgeSeconds = newAge;
    }

    function setKeeper(address newKeeper) external onlyOwner {
        emit KeeperSet(keeper, newKeeper);
        keeper = newKeeper;
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    /**
     * @notice One-shot TWAP bootstrap. Call AFTER `addLiquidity` has seeded the pair.
     * @dev Must be called before the first `sweep()`. Refuses to re-bootstrap.
     *      Setting `lastObservationCumulative` to the current cumulative (which may be 0
     *      if no swap has happened yet) gives a valid baseline; subsequent observations
     *      measure the diff over real elapsed time.
     */
    function bootstrapTwap() external onlyOwner {
        if (lastObservationTimestamp != 0) revert TwapAlreadyBootstrapped();
        IUniswapV2Pair pair = IUniswapV2Pair(uniV2Pair);
        (uint112 r0, uint112 r1, uint32 blockTs) = pair.getReserves();
        if (r0 == 0 || r1 == 0 || blockTs == 0) revert TwapBootstrapNoLiquidity();
        bool spcxIsT0 = _isToken0SPCX();
        uint256 currentCumulative = spcxIsT0
            ? pair.price0CumulativeLast()
            : pair.price1CumulativeLast();
        lastObservationCumulative = currentCumulative;
        lastObservationTimestamp = blockTs;
        emit TwapObservation(currentCumulative, blockTs);
    }

    /**
     * @notice Rescate de cualquier token a recipient. Safe-gated, sin timelock.
     * @dev Intended for tokens sent by mistake and for recovering funds if the CCTP interface changes.
     */
    function rescue(address token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            require(ok, "eth send failed");
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
        emit Rescued(token, to, amount);
    }

    // -------- Sweep --------

    /**
     * @notice Anyone (or keeper preferentemente vía Flashbots Protect) llama esto.
     * @param minUsdcOut    minimum USDC the caller expects (slippage protection)
     * @param swapDeadline  uniswap deadline
     * @dev Updates TWAP observation, then swaps, then bridges. Reverts if any step fails.
     */
    function sweep(uint256 minUsdcOut, uint256 swapDeadline)
        external
        nonReentrant
        whenNotPaused
        onlyKeeperOrOwner
        returns (uint256 usdcOut, uint64 cctpNonce)
    {
        // 1. TWAP sanity check + observation refresh
        _checkAndUpdateTwap();

        // 2. Read balance
        uint256 spcxIn = IERC20(spcxToken).balanceOf(address(this));
        if (spcxIn == 0) revert NoBalance();

        // 3. Estimate output + threshold
        address[] memory path = new address[](3);
        path[0] = spcxToken;
        path[1] = weth;
        path[2] = usdc;

        uint256[] memory expected = IUniswapV2Router02(uniV2Router).getAmountsOut(spcxIn, path);
        uint256 expectedUsdc = expected[expected.length - 1];

        if (expectedUsdc < sweepThresholdUsdc) revert BelowSweepThreshold(expectedUsdc, sweepThresholdUsdc);

        // Apply max slippage ceiling on top of caller's minUsdcOut
        uint256 enforcedMin = (expectedUsdc * (BPS_DENOMINATOR - maxSlippageBps)) / BPS_DENOMINATOR;
        if (minUsdcOut < enforcedMin) minUsdcOut = enforcedMin;

        // 4. Approve and swap
        // SPCXM tax-exempts this contract → V2 router can do a normal swap (no FoT path needed)
        IERC20(spcxToken).forceApprove(uniV2Router, spcxIn);
        uint256[] memory amounts = IUniswapV2Router02(uniV2Router).swapExactTokensForTokens(
            spcxIn, minUsdcOut, path, address(this), swapDeadline
        );
        usdcOut = amounts[amounts.length - 1];
        if (usdcOut < minUsdcOut) revert InsufficientUsdcOut(usdcOut, minUsdcOut);
        if (usdcOut < MIN_SWEEP_USDC) revert BelowSweepThreshold(usdcOut, MIN_SWEEP_USDC);

        // 5. Bridge via CCTP V2
        IERC20(usdc).forceApprove(cctpTokenMessenger, usdcOut);
        cctpNonce = ITokenMessenger(cctpTokenMessenger).depositForBurn(
            usdcOut, destinationDomain, destinationForwarder, usdc
        );

        emit Swept(spcxIn, usdcOut, cctpNonce);
    }

    // -------- TWAP --------

    function _isToken0SPCX() internal view returns (bool) {
        return IUniswapV2Pair(uniV2Pair).token0() == spcxToken;
    }

    /**
     * @dev Naïve V2 TWAP sanity check:
     *      - Read current cumulative + timestamp
     *      - If last observation is too stale OR too fresh (<60s), require a new one and abort
     *        (so attacker can't seed a manipulated observation in the same block they sweep)
     *      - Compute spot reserves price vs TWAP-derived price; abort if divergence >maxSlippageBps*3
     *      - Persist new observation only if we proceed past checks
     */
    function _checkAndUpdateTwap() internal {
        if (lastObservationTimestamp == 0) revert TwapNotBootstrapped();

        IUniswapV2Pair pair = IUniswapV2Pair(uniV2Pair);
        (uint112 r0, uint112 r1, uint32 blockTs) = pair.getReserves();
        bool spcxIsT0 = _isToken0SPCX();
        uint256 currentCumulative = spcxIsT0 ? pair.price0CumulativeLast() : pair.price1CumulativeLast();

        uint32 age = blockTs - lastObservationTimestamp; // intentional uint32 wrap-safe arithmetic
        if (age > twapMaxAgeSeconds) revert TwapStale(age, twapMaxAgeSeconds);
        if (age < 60) {
            // require at least 60s of TWAP accumulation before sweep can proceed
            // forces attacker to maintain a manipulation across blocks → cost goes up sharply
            revert TwapStale(age, 60);
        }

        // TWAP price (units: price1/price0 × 2^112 fixed point)
        uint256 twapPriceQ112 = (currentCumulative - lastObservationCumulative) / age;
        // Spot price from reserves: (rOther/rSpcx) shifted by 112
        uint256 spotPriceQ112 = spcxIsT0
            ? (uint256(r1) << 112) / r0
            : (uint256(r0) << 112) / r1;

        // Bound: abort if |spot-twap| / twap > 3 * maxSlippageBps
        uint256 diff = spotPriceQ112 > twapPriceQ112 ? spotPriceQ112 - twapPriceQ112 : twapPriceQ112 - spotPriceQ112;
        uint256 bound = (twapPriceQ112 * uint256(maxSlippageBps) * 3) / BPS_DENOMINATOR;
        if (diff > bound) revert TwapDivergence(spotPriceQ112, twapPriceQ112);

        // Persist new observation
        lastObservationCumulative = currentCumulative;
        lastObservationTimestamp = blockTs;
        emit TwapObservation(currentCumulative, blockTs);
    }
}
