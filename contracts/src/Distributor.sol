// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {BitMaps} from "@openzeppelin/contracts/utils/structs/BitMaps.sol";

/**
 * @title Distributor
 * @notice Distribución pro-rata de USDC por epoch. Snapshot off-chain → Merkle root on-chain.
 *         Holders claim con prueba. Tras 8 epochs sin claim, el USDC vuelve al treasury.
 *
 * @dev Seguridad:
 *      - Roots publicados por owner (Safe). Recommendation: dejar al final un timelock entre publish y claim window.
 *      - BitMaps para tracking de claims O(1) por epoch, evita double-claim
 *      - Anti-sybil: cada leaf debe tener amount >= MIN_CLAIM_DUST_USDC (off-chain enforced en generator)
 *      - rescue() solo callable post-EPOCH_EXPIRY_WEEKS por owner
 */
contract Distributor is Ownable2Step, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;
    using BitMaps for BitMaps.BitMap;

    // -------- Constants --------

    uint256 public constant EPOCH_EXPIRY_WEEKS = 8;
    uint256 public constant SECONDS_PER_WEEK = 7 * 24 * 60 * 60;
    uint256 public constant MIN_CLAIM_DUST_USDC = 100_000; // 0.10 USDC (6 decimals) → anti-sybil floor

    // -------- Immutables --------

    address public immutable usdc;

    // -------- Epoch storage --------

    struct Epoch {
        bytes32 merkleRoot;
        uint128 totalAllocated; // sum of all leaves' amounts (sanity)
        uint128 totalFunded;    // USDC sent in for this epoch
        uint128 totalClaimed;
        uint64 createdAt;
        uint64 expiresAt;       // createdAt + EPOCH_EXPIRY_WEEKS
        bool swept;             // unclaimed swept to treasury
        address treasuryReturnSnapshot; // snapshotted at createEpoch to prevent post-hoc redirection (H-02)
    }

    mapping(uint256 epochId => Epoch) public epochs;
    mapping(uint256 epochId => BitMaps.BitMap) private claimed;
    uint256 public nextEpochId;

    address public treasuryReturn; // address unclaimed USDC returns to (Safe)

    // -------- Events --------

    event EpochCreated(uint256 indexed epochId, bytes32 merkleRoot, uint128 totalAllocated, uint128 funded);
    event Claimed(uint256 indexed epochId, uint256 indexed leafIndex, address indexed account, uint128 amount);
    event EpochSwept(uint256 indexed epochId, uint128 amount, address to);
    event TreasuryReturnSet(address indexed oldAddr, address indexed newAddr);
    event Rescued(address indexed token, address indexed to, uint256 amount);

    // -------- Errors --------

    error AlreadyClaimed();
    error InvalidProof();
    error EpochExpired();
    error EpochNotExpired();
    error EpochAlreadySwept();
    error ZeroAddress();
    error AmountTooLow();
    error UnderfundedEpoch(uint128 funded, uint128 allocated);

    constructor(address _usdc, address _owner, address _treasuryReturn) Ownable(_owner) {
        if (_usdc == address(0) || _owner == address(0) || _treasuryReturn == address(0)) {
            revert ZeroAddress();
        }
        usdc = _usdc;
        treasuryReturn = _treasuryReturn;
        emit TreasuryReturnSet(address(0), _treasuryReturn);
    }

    // -------- Admin --------

    function setTreasuryReturn(address newAddr) external onlyOwner {
        if (newAddr == address(0)) revert ZeroAddress();
        emit TreasuryReturnSet(treasuryReturn, newAddr);
        treasuryReturn = newAddr;
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    /**
     * @notice Publica un nuevo epoch con su Merkle root y la cantidad total USDC asignada.
     *         Requiere que el contrato tenga >= totalAllocated en USDC (pre-funded).
     *
     * @dev Owner (Safe) llama esto después de:
     *      1. Recibir USDC en este contrato desde el flow Hyperliquid→bridge→here
     *      2. Off-chain merkle generator produce root + totalAllocated
     *      3. Safe firma createEpoch
     */
    function createEpoch(bytes32 merkleRoot, uint128 totalAllocated)
        external
        onlyOwner
        whenNotPaused
        returns (uint256 epochId)
    {
        if (merkleRoot == bytes32(0)) revert ZeroAddress();
        // Verify the contract holds at least totalAllocated USDC over and above previously-allocated-but-unclaimed amounts
        uint128 funded = uint128(IERC20(usdc).balanceOf(address(this)));
        uint128 outstanding = _outstanding();
        if (funded < outstanding + totalAllocated) {
            // Saturating subtraction so the custom error reports the actual free balance
            // instead of underflow-panicking when funded < outstanding (H-04).
            uint128 free = funded > outstanding ? funded - outstanding : 0;
            revert UnderfundedEpoch(free, totalAllocated);
        }

        epochId = nextEpochId++;
        epochs[epochId] = Epoch({
            merkleRoot: merkleRoot,
            totalAllocated: totalAllocated,
            totalFunded: totalAllocated, // earmarked
            totalClaimed: 0,
            createdAt: uint64(block.timestamp),
            expiresAt: uint64(block.timestamp + EPOCH_EXPIRY_WEEKS * SECONDS_PER_WEEK),
            swept: false,
            treasuryReturnSnapshot: treasuryReturn // H-02: snapshot at creation
        });

        emit EpochCreated(epochId, merkleRoot, totalAllocated, totalAllocated);
    }

    /**
     * @notice Holder claims su porción del epoch.
     *
     * @param epochId       which epoch
     * @param leafIndex     position in the merkle tree (used to mark in BitMap)
     * @param account       beneficiary
     * @param amount        USDC owed (6 decimals)
     * @param merkleProof   proof
     *
     * @dev Leaf format: keccak256(abi.encodePacked(leafIndex, account, amount))
     *      Generator produces leaves sorted by account ascending for deterministic root.
     */
    function claim(
        uint256 epochId,
        uint256 leafIndex,
        address account,
        uint128 amount,
        bytes32[] calldata merkleProof
    ) external nonReentrant whenNotPaused {
        Epoch storage e = epochs[epochId];
        if (block.timestamp >= e.expiresAt) revert EpochExpired();
        if (amount < MIN_CLAIM_DUST_USDC) revert AmountTooLow();
        if (claimed[epochId].get(leafIndex)) revert AlreadyClaimed();

        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(leafIndex, account, amount))));
        if (!MerkleProof.verify(merkleProof, e.merkleRoot, leaf)) revert InvalidProof();

        claimed[epochId].set(leafIndex);
        e.totalClaimed += amount;

        IERC20(usdc).safeTransfer(account, amount);
        emit Claimed(epochId, leafIndex, account, amount);
    }

    /**
     * @notice Tras EPOCH_EXPIRY_WEEKS sin claim, anyone-callable (owner-callable in practice)
     *         para devolver el USDC no reclamado al treasury.
     */
    function sweepExpiredEpoch(uint256 epochId) external nonReentrant {
        Epoch storage e = epochs[epochId];
        if (block.timestamp < e.expiresAt) revert EpochNotExpired();
        if (e.swept) revert EpochAlreadySwept();

        uint128 unclaimed = e.totalAllocated - e.totalClaimed;
        e.swept = true;

        // H-02: use snapshotted treasuryReturn from epoch creation, NOT the live
        // storage value, so a post-hoc setTreasuryReturn cannot redirect unclaimed funds.
        address dest = e.treasuryReturnSnapshot;
        if (unclaimed > 0) {
            IERC20(usdc).safeTransfer(dest, unclaimed);
        }
        emit EpochSwept(epochId, unclaimed, dest);
    }

    // -------- Views --------

    function isClaimed(uint256 epochId, uint256 leafIndex) external view returns (bool) {
        return claimed[epochId].get(leafIndex);
    }

    function _outstanding() internal view returns (uint128) {
        // Sum of (totalAllocated - totalClaimed) for all not-yet-swept epochs.
        // Linear pass; epochs grow ~weekly so this is bounded for years.
        uint128 sum;
        uint256 n = nextEpochId;
        for (uint256 i; i < n; ++i) {
            Epoch storage e = epochs[i];
            if (!e.swept) {
                sum += (e.totalAllocated - e.totalClaimed);
            }
        }
        return sum;
    }

    // -------- Rescue (defensive) --------

    /**
     * @notice Rescate de tokens no-USDC enviados por error. USDC requiere swept-or-expired guard.
     */
    function rescue(address token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (token == usdc) {
            // For USDC, only allow rescue of "free" balance: balance - outstanding obligations
            uint256 free = IERC20(usdc).balanceOf(address(this)) - _outstanding();
            require(amount <= free, "USDC reserved for active epochs");
        }
        IERC20(token).safeTransfer(to, amount);
        emit Rescued(token, to, amount);
    }
}
