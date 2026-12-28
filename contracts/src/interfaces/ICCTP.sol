// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @notice Circle CCTP V2 TokenMessenger interface (Ethereum mainnet).
 * @dev Production address resolved at deploy time via configurable immutable.
 *      Reference: https://developers.circle.com/stablecoins/docs/evm-smart-contracts
 *
 * Domain IDs:
 *   Ethereum = 0
 *   Avalanche = 1
 *   Optimism = 2
 *   Arbitrum = 3
 *   Base = 6
 *   Polygon = 7
 */
interface ITokenMessenger {
    function depositForBurn(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        address burnToken
    ) external returns (uint64 nonce);

    function depositForBurnWithCaller(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        address burnToken,
        bytes32 destinationCaller
    ) external returns (uint64 nonce);
}

interface IMessageTransmitter {
    function receiveMessage(bytes calldata message, bytes calldata attestation)
        external
        returns (bool success);
}
