// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SPCXMeme} from "../src/SPCXMeme.sol";
import {TreasuryRouter} from "../src/TreasuryRouter.sol";
import {Distributor} from "../src/Distributor.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {IUniswapV2Factory, IUniswapV2Pair, IUniswapV2Router02} from "../src/interfaces/IUniswapV2.sol";

/**
 * @title SelfAuditPatches — coverage for the 6 findings fixed in the internal review
 *
 * Tests:
 *  - C-01: bootstrapTwap happy + revert paths (NotBootstrapped, AlreadyBootstrapped, NoLiquidity)
 *  - H-02: snapshotted treasuryReturn survives setTreasuryReturn
 *  - H-04: createEpoch saturating subtraction (funded < outstanding)
 *
 * (C-02 + H-01 + H-03 are off-chain TypeScript fixes; their tests live in /executor/test.)
 */

// ============================================================
//                       Test 1: C-01 (TWAP bootstrap)
// ============================================================
//
// These tests use a MockV2Pair so they don't require a fork.

contract MockV2Pair is IUniswapV2Pair {
    address public override token0;
    address public override token1;
    uint112 private reserve0;
    uint112 private reserve1;
    uint32 private blockTimestampLast;
    uint256 public override price0CumulativeLast;
    uint256 public override price1CumulativeLast;

    constructor(address _token0, address _token1) {
        token0 = _token0;
        token1 = _token1;
    }

    function setReserves(uint112 _r0, uint112 _r1, uint32 _ts) external {
        reserve0 = _r0;
        reserve1 = _r1;
        blockTimestampLast = _ts;
    }

    function setCumulatives(uint256 _p0, uint256 _p1) external {
        price0CumulativeLast = _p0;
        price1CumulativeLast = _p1;
    }

    function getReserves() external view override returns (uint112, uint112, uint32) {
        return (reserve0, reserve1, blockTimestampLast);
    }
}

contract TwapBootstrapTest is Test {
    SPCXMeme internal token;
    MockERC20 internal weth;
    MockERC20 internal usdc;
    MockV2Pair internal pair;
    TreasuryRouter internal router;

    address internal deployer = makeAddr("deployer");
    address internal cctpMessenger = makeAddr("cctp");

    function setUp() public {
        vm.prank(deployer);
        token = new SPCXMeme(deployer);
        weth = new MockERC20("WETH", "WETH", 18);
        usdc = new MockERC20("USDC", "USDC", 6);

        // Create pair with SPCXMeme as token0 (or token1, doesn't matter for these tests).
        pair = new MockV2Pair(address(token), address(weth));

        vm.prank(deployer);
        router = new TreasuryRouter(
            address(token),
            address(weth),
            address(usdc),
            makeAddr("v2router"),
            address(pair),
            cctpMessenger,
            3, // arbitrum domain
            bytes32(uint256(uint160(makeAddr("masterEoaArb")))),
            deployer
        );
    }

    function test_constructor_leavesObservationZero() public view {
        // C-01: constructor must NOT bootstrap. Both fields should be zero.
        assertEq(router.lastObservationTimestamp(), 0);
        assertEq(router.lastObservationCumulative(), 0);
    }

    function test_sweep_revertsBeforeBootstrap() public {
        // Pretend the pair has liquidity but we never bootstrapped.
        pair.setReserves(900_000_000e18, 1 ether, uint32(block.timestamp));
        pair.setCumulatives(123, 456);

        vm.prank(deployer);
        vm.expectRevert(TreasuryRouter.TwapNotBootstrapped.selector);
        router.sweep(0, block.timestamp + 1 hours);
    }

    function test_bootstrapTwap_revertsIfNoLiquidity() public {
        // Reserves are zero — bootstrap should refuse.
        vm.prank(deployer);
        vm.expectRevert(TreasuryRouter.TwapBootstrapNoLiquidity.selector);
        router.bootstrapTwap();
    }

    function test_bootstrapTwap_happyPath() public {
        pair.setReserves(900_000_000e18, 1 ether, uint32(block.timestamp));
        pair.setCumulatives(12345, 67890);

        vm.prank(deployer);
        router.bootstrapTwap();

        // Pair has SPCXMeme as token0, so we expect price0CumulativeLast
        assertEq(router.lastObservationCumulative(), 12345);
        assertEq(router.lastObservationTimestamp(), uint32(block.timestamp));
    }

    function test_bootstrapTwap_revertsIfAlreadyBootstrapped() public {
        pair.setReserves(900_000_000e18, 1 ether, uint32(block.timestamp));
        pair.setCumulatives(12345, 67890);

        vm.prank(deployer);
        router.bootstrapTwap();

        vm.prank(deployer);
        vm.expectRevert(TreasuryRouter.TwapAlreadyBootstrapped.selector);
        router.bootstrapTwap();
    }

    function test_bootstrapTwap_onlyOwner() public {
        pair.setReserves(900_000_000e18, 1 ether, uint32(block.timestamp));
        vm.prank(makeAddr("randomEoa"));
        vm.expectRevert();
        router.bootstrapTwap();
    }
}

// ============================================================
//                       Test 2: H-02 (snapshotted treasuryReturn)
// ============================================================

contract DistributorSnapshotTest is Test {
    Distributor internal dist;
    MockERC20 internal usdc;
    address internal owner = makeAddr("safe");
    address internal originalTreasury = makeAddr("originalTreasury");
    address internal attacker = makeAddr("attacker");

    address internal alice = makeAddr("alice");

    function setUp() public {
        usdc = new MockERC20("USDC", "USDC", 6);
        dist = new Distributor(address(usdc), owner, originalTreasury);
    }

    function _trivialRoot() internal view returns (bytes32) {
        // Single leaf for alice with 200_000 micro-USDC
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(uint256(0), alice, uint128(200_000)))));
        return leaf; // root == leaf for a tree of 1
    }

    function test_sweepExpired_usesSnapshottedTreasuryReturn() public {
        // Fund + create epoch
        usdc.mint(address(dist), 600_000);
        vm.prank(owner);
        dist.createEpoch(_trivialRoot(), 600_000);

        // Owner changes treasuryReturn to attacker BEFORE expiry
        vm.prank(owner);
        dist.setTreasuryReturn(attacker);

        // Fast-forward past expiry
        vm.warp(block.timestamp + 8 weeks + 1);

        // Sweep — should send to originalTreasury (snapshotted at createEpoch),
        // NOT to attacker (live value)
        dist.sweepExpiredEpoch(0);

        assertEq(usdc.balanceOf(originalTreasury), 600_000);
        assertEq(usdc.balanceOf(attacker), 0);
    }

    function test_newEpochs_useNewTreasuryReturn() public {
        // H-02 fix: change is retroactive-safe but NOT for future epochs
        // Epoch 0: original
        usdc.mint(address(dist), 600_000);
        vm.prank(owner);
        dist.createEpoch(_trivialRoot(), 200_000);

        // Change treasuryReturn for future epochs
        address newTreasury = makeAddr("newTreasury");
        vm.prank(owner);
        dist.setTreasuryReturn(newTreasury);

        // Epoch 1: new
        bytes32 differentRoot = keccak256(abi.encode("epoch1"));
        vm.prank(owner);
        dist.createEpoch(differentRoot, 200_000);

        // Fast-forward + sweep both
        vm.warp(block.timestamp + 8 weeks + 1);
        dist.sweepExpiredEpoch(0);
        dist.sweepExpiredEpoch(1);

        // Epoch 0 went to originalTreasury, epoch 1 went to newTreasury
        assertEq(usdc.balanceOf(originalTreasury), 200_000);
        assertEq(usdc.balanceOf(newTreasury), 200_000);
    }
}

// ============================================================
//                       Test 3: H-04 (saturating sub)
// ============================================================

contract DistributorSaturatingSubTest is Test {
    Distributor internal dist;
    MockERC20 internal usdc;
    address internal owner = makeAddr("safe");
    address internal alice = makeAddr("alice");

    function setUp() public {
        usdc = new MockERC20("USDC", "USDC", 6);
        dist = new Distributor(address(usdc), owner, owner);
    }

    function _leafForAmount(uint128 amount) internal view returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(uint256(0), alice, amount))));
    }

    function test_createEpoch_revertsWithCustomErrorWhenUnderfunded() public {
        // Fund only 100k, but try to allocate 200k
        usdc.mint(address(dist), 100_000);
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                Distributor.UnderfundedEpoch.selector,
                uint128(100_000), // free balance
                uint128(200_000)  // requested allocation
            )
        );
        dist.createEpoch(_leafForAmount(200_000), 200_000);
    }

    function test_createEpoch_saturatingSubWhenLiveBalanceLowerThanOutstanding() public {
        // Edge case: contract is "underfunded" relative to obligations. H-04 fix
        // ensures we don't underflow in the error message construction.
        // Setup: create epoch 0 with 200k, then drain contract via fake transfer,
        // then attempt to create epoch 1 → should revert with `free = 0` in error.
        usdc.mint(address(dist), 400_000);
        vm.prank(owner);
        dist.createEpoch(_leafForAmount(200_000), 200_000);

        // Drain via mint reversal trick: set balance lower than outstanding.
        // For MockERC20 we can't burn from contract directly without a function;
        // instead, we use vm.store to manipulate the balance slot.
        bytes32 slot = keccak256(abi.encode(address(dist), uint256(0))); // ERC20 _balances mapping at slot 0
        vm.store(address(usdc), slot, bytes32(uint256(100_000))); // funded=100k, outstanding=200k

        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                Distributor.UnderfundedEpoch.selector,
                uint128(0),       // saturated free = 0 (no underflow)
                uint128(100_000)
            )
        );
        dist.createEpoch(_leafForAmount(100_000), 100_000);
    }
}
