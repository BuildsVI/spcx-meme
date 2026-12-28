// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @notice Hyperliquid Bridge2 (Arbitrum) interface.
 * @dev Deployed at 0x2df1c51e09aecf9cacb7bc98cb1742757f163df7 on Arbitrum One.
 *      Only accepts native USDC (0xaf88d065e77c8cC2239327C5EDb3A432268e5831).
 *      USDC.e (bridged variant) is NOT accepted — funds would be lost.
 *      Minimum deposit: 5 USDC. <5 USDC deposits are dropped on the validator side.
 *      Credit to HyperCore typically <1 minute.
 *
 *      Reference: https://github.com/hyperliquid-dex/contracts/blob/master/Bridge2.sol
 */
interface IHyperliquidBridge2 {
    /**
     * @notice Deposit native USDC to Hyperliquid HyperCore. Credits the L1 trading account of msg.sender.
     * @dev `user` parameter in some versions; verify exact signature pre-deploy via Arbiscan ABI.
     *      We use `deposit(uint64)` with amount as uint64 of micro-USDC (6 decimals → uint64 fits up to ~18.4T USDC).
     */
    function batchedDepositWithPermit(
        DepositWithPermit[] calldata deposits
    ) external;

    struct DepositWithPermit {
        address user;
        uint64 usd; // micro-USDC, 6 decimals
        uint64 deadline;
        Signature signature;
    }

    struct Signature {
        uint256 r;
        uint256 s;
        uint8 v;
    }
}

/**
 * @notice Fallback minimal ABI for the deposit flow without permit.
 * @dev Used when we approve USDC and then call a plain deposit. Verify at deploy time.
 */
interface IHyperliquidBridge2Simple {
    function deposit(uint64 amount) external;
}
