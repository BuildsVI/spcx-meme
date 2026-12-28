// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {SPCXMeme} from "../src/SPCXMeme.sol";
import {TreasuryRouter} from "../src/TreasuryRouter.sol";
import {Distributor} from "../src/Distributor.sol";
import {IUniswapV2Factory, IUniswapV2Router02} from "../src/interfaces/IUniswapV2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title Deploy
 * @notice Mainnet deployment script for $SPCX strategy.
 *
 * Run in stages so the project lead can review state between each step. Forge supports
 * --resume and per-fn flags; we structure as separate scripts and the
 * runbook walks through each call.
 *
 *   Stage 1: deploySPCXMeme        → token contract live, supply minted to deployer
 *   Stage 2: deployTreasuryRouter  → router live; token.setTreasuryRouter executed
 *   Stage 3: deployDistributor     → distributor live
 *   Stage 4: createV2Pair          → V2 pair created, token.setPool whitelisted
 *   Stage 5: addInitialLiquidity   → 900M tokens + WETH seed → LP tokens
 *   Stage 6: lockLP                → LP tokens locked at Team Finance 90 days
 *   Stage 7: handoffOwnership      → transferOwnership to Safe (2-step)
 *
 * Each stage emits clear console output. The project lead verifies on Etherscan after each
 * before proceeding.
 *
 * Env vars required:
 *   PRIVATE_KEY              deployer PK (a fresh EOA used ONLY for deploy — burn after)
 *   SAFE_ADDRESS             2-of-3 Gnosis Safe address
 *   KEEPER_ADDRESS           KMS-derived keeper EOA
 *   MASTER_EOA_ARB           KMS-derived master EOA (used as Arbitrum recipient on CCTP burns)
 *   WETH_LIQUIDITY_AMOUNT    e.g. 25000000000000000000 (25 WETH = ~$50k)
 *
 * Constants (Ethereum mainnet):
 *   WETH                       0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2
 *   USDC                       0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
 *   UNISWAP_V2_ROUTER02        0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D
 *   UNISWAP_V2_FACTORY         0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f
 *   CCTP_TOKEN_MESSENGER_V2    0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d  ← VERIFY AT DEPLOY TIME
 *   CCTP_DOMAIN_ARBITRUM       3
 *
 * Usage:
 *   forge script script/Deploy.s.sol:Deploy --rpc-url $MAINNET_RPC_URL \
 *       --sig "deploySPCXMeme()" --broadcast --verify
 *
 *   # ... wait for the project lead approval on Etherscan ...
 *
 *   forge script script/Deploy.s.sol:Deploy --rpc-url $MAINNET_RPC_URL \
 *       --sig "deployTreasuryRouter(address)" 0xDEPLOYED_TOKEN --broadcast --verify
 *
 *   # ... etc per stage ...
 */
contract Deploy is Script {
    // -------- Mainnet constants (verify before deploy) --------
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant UNI_V2_ROUTER = 0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D;
    address constant UNI_V2_FACTORY = 0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f;
    address constant CCTP_TOKEN_MESSENGER = 0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d;
    uint32 constant CCTP_DOMAIN_ARBITRUM = 3;

    // -------- Stage 1 --------

    function deploySPCXMeme() external returns (SPCXMeme token) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        vm.startBroadcast(pk);

        token = new SPCXMeme(deployer);
        console2.log("==============================================");
        console2.log("SPCXMeme deployed:", address(token));
        console2.log("Deployer + initial holder:", deployer);
        console2.log("Total supply:", token.totalSupply());
        console2.log("Buy tax bps:", token.buyTaxBps());
        console2.log("Sell tax bps:", token.sellTaxBps());
        console2.log("==============================================");

        vm.stopBroadcast();
    }

    // -------- Stage 2 --------

    /**
     * @notice Deploys TreasuryRouter and points the token at it.
     * @param token already-deployed SPCXMeme
     * @param masterEoaArb the KMS master EOA on Arbitrum (CCTP destination)
     *                     left-padded into bytes32 for CCTP `mintRecipient`
     */
    function deployTreasuryRouter(address token, address masterEoaArb)
        external
        returns (TreasuryRouter router)
    {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        vm.startBroadcast(pk);

        // CCTP destination as bytes32 (left-padded address)
        bytes32 dest = bytes32(uint256(uint160(masterEoaArb)));

        // We need the V2 pair address first. If not created, Stage 4 handles that.
        // For now, we create the pair here if missing.
        address pair = IUniswapV2Factory(UNI_V2_FACTORY).getPair(token, WETH);
        if (pair == address(0)) {
            pair = IUniswapV2Factory(UNI_V2_FACTORY).createPair(token, WETH);
            console2.log("Created V2 pair:", pair);
        } else {
            console2.log("Existing V2 pair:", pair);
        }

        router = new TreasuryRouter(
            token,
            WETH,
            USDC,
            UNI_V2_ROUTER,
            pair,
            CCTP_TOKEN_MESSENGER,
            CCTP_DOMAIN_ARBITRUM,
            dest,
            deployer // initial owner; transferred to Safe in stage 7
        );

        // Point the token at the router AND whitelist the pair as a tax-applying pool
        SPCXMeme(token).setTreasuryRouter(address(router));
        SPCXMeme(token).setPool(pair, true);

        console2.log("==============================================");
        console2.log("TreasuryRouter deployed:", address(router));
        console2.log("Token.treasuryRouter set OK");
        console2.log("Token.isPool[pair] set OK");
        console2.log("==============================================");

        vm.stopBroadcast();
    }

    // -------- Stage 3 --------

    function deployDistributor(address safe)
        external
        returns (Distributor dist)
    {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(pk);

        dist = new Distributor(USDC, safe, safe);

        console2.log("==============================================");
        console2.log("Distributor deployed:", address(dist));
        console2.log("USDC:", USDC);
        console2.log("Initial owner (Safe):", safe);
        console2.log("treasuryReturn (Safe):", safe);
        console2.log("==============================================");

        vm.stopBroadcast();
    }

    // -------- Stage 4 + 5: Liquidity --------

    /**
     * @notice Adds initial liquidity to V2 pair. Deployer must hold:
     *           - 900M SPCXM (from constructor mint)
     *           - WETH equal to WETH_LIQUIDITY_AMOUNT env var
     *
     * @dev We do NOT use Uniswap's universal router; we call Router02 directly.
     *      Slippage is set to 0 because this is the very first liquidity add
     *      (no other LPs exist yet, no manipulation possible).
     */
    function addInitialLiquidity(address token) external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        uint256 wethAmount = vm.envUint("WETH_LIQUIDITY_AMOUNT");
        uint256 tokenAmount = 900_000_000e18;

        vm.startBroadcast(pk);

        require(
            IERC20(token).balanceOf(deployer) >= tokenAmount,
            "deployer SPCXM balance insufficient"
        );
        require(
            IERC20(WETH).balanceOf(deployer) >= wethAmount,
            "deployer WETH balance insufficient (wrap ETH first)"
        );

        IERC20(token).approve(UNI_V2_ROUTER, tokenAmount);
        IERC20(WETH).approve(UNI_V2_ROUTER, wethAmount);

        (uint256 amountToken, uint256 amountEth, uint256 liquidity) =
            IUniswapV2Router02(UNI_V2_ROUTER).addLiquidity(
                token,
                WETH,
                tokenAmount,
                wethAmount,
                0, // first add, no slippage protection needed
                0,
                deployer, // LP tokens to deployer; locked in next stage
                block.timestamp + 600
            );

        console2.log("==============================================");
        console2.log("Liquidity added:");
        console2.log("  SPCXM:", amountToken);
        console2.log("  WETH:", amountEth);
        console2.log("  LP tokens minted to deployer:", liquidity);
        console2.log("");
        console2.log("NEXT STEP: lock these LP tokens at Team Finance");
        console2.log("  https://www.team.finance/lock-tokens");
        console2.log("  Duration: 90 days minimum");
        console2.log("==============================================");

        vm.stopBroadcast();
    }

    // -------- Stage 7: Ownership handoff --------

    function handoffOwnership(address token, address router, address safe) external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(pk);

        // Token: also setup keeper as treasury-exempt before handoff (already done in setTreasuryRouter)
        // Token: transfer ownership to Safe (2-step → Safe must acceptOwnership)
        SPCXMeme(token).transferOwnership(safe);

        // Router: ownership currently with deployer (we passed deployer in stage 2)
        TreasuryRouter(router).transferOwnership(safe);

        console2.log("==============================================");
        console2.log("Ownership transferred to Safe:", safe);
        console2.log("Safe MUST call acceptOwnership() on both contracts.");
        console2.log("==============================================");

        vm.stopBroadcast();
    }

    /**
     * @notice Sets the keeper EOA on the TreasuryRouter. Called by deployer
     *         BEFORE ownership handoff (stage 7), OR by Safe after handoff.
     */
    function setKeeperOnRouter(address router, address keeper) external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(pk);

        TreasuryRouter(router).setKeeper(keeper);
        console2.log("Keeper set:", keeper);

        vm.stopBroadcast();
    }
}
