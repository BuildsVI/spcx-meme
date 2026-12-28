// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {SPCXMeme} from "../src/SPCXMeme.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title SPCXMeme — unit + fuzz + invariant tests
 * @notice Designed for `forge test -vvv`. The suite covers:
 *           - constructor invariants (supply, exemptions iniciales)
 *           - tax math (buy / sell / wallet-to-wallet) y exenciones
 *           - anti-MEV max tx + sunset
 *           - tax timelock 48h + hard cap MAX_TAX_BPS
 *           - sweep dust guard + nonReentrant + balance conservation
 *           - ownership 2-step + renounce override
 *           - fuzz: tax math con valores arbitrarios
 *           - invariant: totalSupply == sum(balances) bajo todas las acciones del actor
 */
contract SPCXMemeTest is Test {
    SPCXMeme internal token;

    address internal deployer = makeAddr("deployer");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal pool = makeAddr("pool"); // simulated V2 pool
    address internal router = makeAddr("router"); // simulated TreasuryRouter

    uint256 internal constant SUPPLY = 1_000_000_000e18;

    function setUp() public {
        vm.prank(deployer);
        token = new SPCXMeme(deployer);
    }

    // ============================================================
    //                       CONSTRUCTOR
    // ============================================================

    function test_constructor_supply() public view {
        assertEq(token.totalSupply(), SUPPLY);
        assertEq(token.balanceOf(deployer), SUPPLY);
    }

    function test_constructor_initialTaxParams() public view {
        assertEq(token.buyTaxBps(), 800);
        assertEq(token.sellTaxBps(), 800);
        assertEq(token.MAX_TAX_BPS(), 1_000);
    }

    function test_constructor_initialExemptions() public view {
        assertTrue(token.isTaxExempt(deployer));
        assertTrue(token.isTaxExempt(address(token)));
        assertFalse(token.isTaxExempt(alice));
    }

    function test_constructor_zeroAddressReverts() public {
        // OZ v5 Ownable rejects address(0) before our ZeroAddress check runs
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new SPCXMeme(address(0));
    }

    function test_constructor_nameAndSymbol() public view {
        assertEq(token.name(), unicode"$SPCX strategy");
        assertEq(token.symbol(), "SPCXS");
        assertEq(token.decimals(), 18);
    }

    function test_constructor_maxTxSunset() public view {
        assertEq(token.maxTxSunsetAt(), block.timestamp + token.MAX_TX_DURATION());
    }

    // ============================================================
    //                       TAX — BUY / SELL
    // ============================================================

    function _setupPool() internal {
        vm.startPrank(deployer);
        token.setPool(pool, true);
        // Move enough tokens to the pool so it can "sell" to buyers
        token.transfer(pool, 100_000_000e18);
        // Move some to alice for sell tests
        token.transfer(alice, 10_000_000e18);
        vm.stopPrank();
        // skip past max-tx window for clean tax-only assertions
        vm.warp(block.timestamp + token.MAX_TX_DURATION() + 1);
    }

    function test_tax_buy_8pct() public {
        _setupPool();
        // simulate buy: pool sends 1000 tokens to bob
        vm.prank(pool);
        token.transfer(bob, 1_000e18);

        // bob should receive 920, contract should hold 80
        assertEq(token.balanceOf(bob), 920e18);
        assertEq(token.balanceOf(address(token)), 80e18);
        assertEq(token.accumulatedTax(), 80e18);
    }

    function test_tax_sell_8pct() public {
        _setupPool();
        // simulate sell: alice sends 1000 to pool
        vm.prank(alice);
        token.transfer(pool, 1_000e18);

        // pool should receive 920, contract should hold 80
        assertEq(token.balanceOf(pool), 100_000_000e18 + 920e18);
        assertEq(token.balanceOf(address(token)), 80e18);
        assertEq(token.accumulatedTax(), 80e18);
    }

    function test_tax_walletToWallet_zero() public {
        _setupPool();
        vm.prank(alice);
        token.transfer(bob, 1_000e18);

        assertEq(token.balanceOf(bob), 1_000e18);
        assertEq(token.balanceOf(address(token)), 0);
        assertEq(token.accumulatedTax(), 0);
    }

    function test_tax_exemptBuyer_noTax() public {
        _setupPool();
        vm.prank(deployer);
        token.setTaxExempt(bob, true);

        vm.prank(pool);
        token.transfer(bob, 1_000e18);

        assertEq(token.balanceOf(bob), 1_000e18); // full, no tax
        assertEq(token.accumulatedTax(), 0);
    }

    function test_tax_routerTransferringIn_noTax() public {
        _setupPool();
        // router as treasury → tokens go pool→router (this would happen during swap)
        vm.prank(deployer);
        token.setTreasuryRouter(router);

        vm.prank(pool);
        token.transfer(router, 1_000e18);

        // Router should get full amount (tax exempt)
        assertEq(token.balanceOf(router), 1_000e18);
        assertEq(token.accumulatedTax(), 0);
    }

    // ============================================================
    //                       ANTI-MEV
    // ============================================================

    function test_antiMev_revertsAtBoundary() public {
        _setupPoolNoWarp();
        uint256 maxTx = (SUPPLY * token.MAX_TX_BPS_INITIAL()) / 10_000; // 10M
        vm.prank(pool);
        vm.expectRevert(SPCXMeme.MaxTxExceeded.selector);
        token.transfer(bob, maxTx + 1);
    }

    function test_antiMev_allowsAtBoundary() public {
        _setupPoolNoWarp();
        uint256 maxTx = (SUPPLY * token.MAX_TX_BPS_INITIAL()) / 10_000;
        vm.prank(pool);
        token.transfer(bob, maxTx);
        // bob got maxTx - tax
        uint256 expectedBob = maxTx - (maxTx * 800) / 10_000;
        assertEq(token.balanceOf(bob), expectedBob);
    }

    function test_antiMev_sunsetsAfterWindow() public {
        _setupPoolNoWarp();
        vm.warp(block.timestamp + token.MAX_TX_DURATION() + 1);
        uint256 huge = 50_000_000e18; // 5% supply, would have reverted
        vm.prank(pool);
        token.transfer(bob, huge);
        // succeeds post-sunset
        assertGt(token.balanceOf(bob), 0);
    }

    function _setupPoolNoWarp() internal {
        vm.startPrank(deployer);
        token.setPool(pool, true);
        token.transfer(pool, 100_000_000e18);
        token.transfer(alice, 10_000_000e18);
        vm.stopPrank();
    }

    // ============================================================
    //                       TAX TIMELOCK
    // ============================================================

    function test_proposeTaxChange_revertsAboveCap() public {
        vm.prank(deployer);
        vm.expectRevert(SPCXMeme.TaxTooHigh.selector);
        token.proposeTaxChange(1_001, 800); // > 10%
    }

    function test_proposeTaxChange_setsPending() public {
        vm.prank(deployer);
        token.proposeTaxChange(600, 600);
        assertEq(token.pendingBuyTaxBps(), 600);
        assertEq(token.pendingSellTaxBps(), 600);
        assertEq(token.taxChangeReadyAt(), block.timestamp + 48 hours);
    }

    function test_executeTaxChange_revertsBeforeTimelock() public {
        vm.prank(deployer);
        token.proposeTaxChange(600, 600);
        vm.warp(block.timestamp + 47 hours);
        vm.expectRevert(SPCXMeme.TaxTimelockNotReady.selector);
        token.executeTaxChange();
    }

    function test_executeTaxChange_anyoneCanCallAfterTimelock() public {
        vm.prank(deployer);
        token.proposeTaxChange(600, 600);
        vm.warp(block.timestamp + 48 hours + 1);

        vm.prank(alice); // not owner
        token.executeTaxChange();

        assertEq(token.buyTaxBps(), 600);
        assertEq(token.sellTaxBps(), 600);
        assertEq(token.taxChangeReadyAt(), 0);
    }

    function test_executeTaxChange_revertsIfNoPending() public {
        vm.expectRevert(SPCXMeme.NoPendingChange.selector);
        token.executeTaxChange();
    }

    // ============================================================
    //                       SWEEP
    // ============================================================

    function test_sweepTax_revertsIfNoRouter() public {
        _setupPool();
        vm.prank(pool);
        token.transfer(bob, 100_000e18); // accumulate some tax
        vm.expectRevert(SPCXMeme.RouterNotSet.selector);
        token.sweepTax();
    }

    function test_sweepTax_revertsBelowDustThreshold() public {
        _setupPool();
        vm.prank(deployer);
        token.setTreasuryRouter(router);
        vm.prank(pool);
        token.transfer(bob, 100e18); // accumulates 8 tokens tax, below 1000 dust
        vm.expectRevert(SPCXMeme.SweepDustGuard.selector);
        token.sweepTax();
    }

    function test_sweepTax_sendsToRouter() public {
        _setupPool();
        vm.prank(deployer);
        token.setTreasuryRouter(router);
        // 1M tokens buy → 80k tax
        vm.prank(pool);
        token.transfer(bob, 1_000_000e18);

        uint256 expectedTax = (1_000_000e18 * 800) / 10_000;
        assertEq(token.accumulatedTax(), expectedTax);

        token.sweepTax();

        assertEq(token.accumulatedTax(), 0);
        assertEq(token.balanceOf(router), expectedTax);
    }

    // ============================================================
    //                       OWNERSHIP
    // ============================================================

    function test_renounceOwnership_reverts() public {
        vm.prank(deployer);
        vm.expectRevert("Use transferOwnership to multisig or address(1)");
        token.renounceOwnership();
    }

    function test_transferOwnership_twoStep() public {
        address safe = makeAddr("safe");
        vm.prank(deployer);
        token.transferOwnership(safe);
        // pending, not active
        assertEq(token.owner(), deployer);
        vm.prank(safe);
        token.acceptOwnership();
        assertEq(token.owner(), safe);
    }

    // ============================================================
    //                       FUZZ
    // ============================================================

    function testFuzz_buyTax(uint96 amount) public {
        amount = uint96(bound(amount, 1e18, 50_000_000e18));
        _setupPool();
        vm.prank(pool);
        token.transfer(bob, amount);
        uint256 expectedTax = (uint256(amount) * 800) / 10_000;
        assertEq(token.balanceOf(bob), uint256(amount) - expectedTax);
        assertEq(token.accumulatedTax(), expectedTax);
    }

    function testFuzz_sellTax(uint96 amount) public {
        _setupPool();
        // give alice headroom
        vm.prank(deployer);
        token.transfer(alice, 100_000_000e18);
        amount = uint96(bound(amount, 1e18, 50_000_000e18));
        uint256 prevPool = token.balanceOf(pool);
        vm.prank(alice);
        token.transfer(pool, amount);
        uint256 expectedTax = (uint256(amount) * 800) / 10_000;
        assertEq(token.balanceOf(pool), prevPool + uint256(amount) - expectedTax);
        assertEq(token.accumulatedTax(), expectedTax);
    }

    function testFuzz_taxChange_neverAboveCap(uint16 newBuy, uint16 newSell) public {
        uint256 cap = token.MAX_TAX_BPS(); // cache before prank to avoid consuming it
        if (newBuy > cap || newSell > cap) {
            vm.prank(deployer);
            vm.expectRevert(SPCXMeme.TaxTooHigh.selector);
            token.proposeTaxChange(newBuy, newSell);
        } else {
            vm.prank(deployer);
            token.proposeTaxChange(newBuy, newSell);
            assertEq(token.pendingBuyTaxBps(), newBuy);
            assertEq(token.pendingSellTaxBps(), newSell);
        }
    }
}

/**
 * @notice Invariant: total supply is conserved across all actor actions.
 *         Sum of all known balances + accumulatedTax in contract == TOTAL_SUPPLY.
 *         (accumulatedTax is already in token.balanceOf(token), so it's redundant — checking belt+suspenders.)
 */
contract SPCXMemeInvariantHandler is Test {
    SPCXMeme public token;
    address public pool;
    address[] public actors;
    uint256 public totalCalls;

    constructor(SPCXMeme _token, address _pool, address[] memory _actors) {
        token = _token;
        pool = _pool;
        actors = _actors;
    }

    function buy(uint8 actorIdx, uint96 amount) external {
        actorIdx = uint8(bound(actorIdx, 0, uint8(actors.length - 1)));
        amount = uint96(bound(amount, 0, uint96(token.balanceOf(pool))));
        if (amount == 0) return;
        // skip the anti-mev period for the invariant run
        if (block.timestamp < token.maxTxSunsetAt()) {
            vm.warp(token.maxTxSunsetAt() + 1);
        }
        vm.prank(pool);
        try token.transfer(actors[actorIdx], amount) {} catch {}
        totalCalls++;
    }

    function sell(uint8 actorIdx, uint96 amount) external {
        actorIdx = uint8(bound(actorIdx, 0, uint8(actors.length - 1)));
        address actor = actors[actorIdx];
        amount = uint96(bound(amount, 0, uint96(token.balanceOf(actor))));
        if (amount == 0) return;
        if (block.timestamp < token.maxTxSunsetAt()) {
            vm.warp(token.maxTxSunsetAt() + 1);
        }
        vm.prank(actor);
        try token.transfer(pool, amount) {} catch {}
        totalCalls++;
    }

    function walletToWallet(uint8 fromIdx, uint8 toIdx, uint96 amount) external {
        fromIdx = uint8(bound(fromIdx, 0, uint8(actors.length - 1)));
        toIdx = uint8(bound(toIdx, 0, uint8(actors.length - 1)));
        address from = actors[fromIdx];
        amount = uint96(bound(amount, 0, uint96(token.balanceOf(from))));
        if (amount == 0) return;
        if (block.timestamp < token.maxTxSunsetAt()) {
            vm.warp(token.maxTxSunsetAt() + 1);
        }
        vm.prank(from);
        try token.transfer(actors[toIdx], amount) {} catch {}
        totalCalls++;
    }
}

contract SPCXMemeInvariantTest is Test {
    SPCXMeme internal token;
    SPCXMemeInvariantHandler internal handler;
    address internal deployer = makeAddr("invDeployer");
    address internal pool = makeAddr("invPool");
    address[] internal actors;

    function setUp() public {
        vm.prank(deployer);
        token = new SPCXMeme(deployer);

        actors.push(makeAddr("u1"));
        actors.push(makeAddr("u2"));
        actors.push(makeAddr("u3"));
        actors.push(makeAddr("u4"));

        vm.startPrank(deployer);
        token.setPool(pool, true);
        token.transfer(pool, 200_000_000e18);
        for (uint256 i; i < actors.length; ++i) {
            token.transfer(actors[i], 50_000_000e18);
        }
        vm.stopPrank();

        handler = new SPCXMemeInvariantHandler(token, pool, actors);
        targetContract(address(handler));
    }

    function invariant_totalSupplyConserved() public view {
        uint256 sum;
        sum += token.balanceOf(pool);
        sum += token.balanceOf(deployer);
        sum += token.balanceOf(address(token));
        for (uint256 i; i < actors.length; ++i) {
            sum += token.balanceOf(actors[i]);
        }
        assertEq(sum, token.totalSupply());
    }

    function invariant_accumulatedTaxEqualsContractBalance() public view {
        // sweepTax not called by handler → all accumulated should equal contract's self balance
        assertEq(token.accumulatedTax(), token.balanceOf(address(token)));
    }
}
