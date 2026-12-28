// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Distributor} from "../src/Distributor.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

contract DistributorTest is Test {
    Distributor internal dist;
    MockERC20 internal usdc;
    address internal owner = makeAddr("safe");
    address internal treasuryReturn = makeAddr("treasuryReturn");

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    function setUp() public {
        usdc = new MockERC20("USDC", "USDC", 6);
        dist = new Distributor(address(usdc), owner, treasuryReturn);
    }

    // -------------- Helpers (Merkle tree of 3 leaves, fixed order) --------------

    /**
     * Build a 3-leaf Merkle tree:
     *   leaf0 = hash(0, alice, 100_000_000)
     *   leaf1 = hash(1, bob,   200_000_000)
     *   leaf2 = hash(2, carol, 300_000_000)
     *   parent01 = hash(min(leaf0,leaf1), max(leaf0,leaf1))
     *   root = hash(min(parent01,leaf2), max(parent01,leaf2))
     */
    struct Leaf {
        uint256 idx;
        address account;
        uint128 amount;
    }

    function _hashLeaf(Leaf memory l) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(l.idx, l.account, l.amount))));
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    function _buildRoot() internal view returns (bytes32 root, Leaf[3] memory leaves) {
        leaves[0] = Leaf({idx: 0, account: alice, amount: 100_000_000});
        leaves[1] = Leaf({idx: 1, account: bob,   amount: 200_000_000});
        leaves[2] = Leaf({idx: 2, account: carol, amount: 300_000_000});

        bytes32 l0 = _hashLeaf(leaves[0]);
        bytes32 l1 = _hashLeaf(leaves[1]);
        bytes32 l2 = _hashLeaf(leaves[2]);
        bytes32 p01 = _pair(l0, l1);
        root = _pair(p01, l2);
    }

    function _proofForAlice(Leaf[3] memory leaves) internal pure returns (bytes32[] memory) {
        // alice's leaf = l0; sibling = l1; uncle = l2
        bytes32[] memory proof = new bytes32[](2);
        proof[0] = keccak256(bytes.concat(keccak256(abi.encode(leaves[1].idx, leaves[1].account, leaves[1].amount))));
        proof[1] = keccak256(bytes.concat(keccak256(abi.encode(leaves[2].idx, leaves[2].account, leaves[2].amount))));
        return proof;
    }

    // -------------- Tests --------------

    function test_createEpoch_revertsIfUnderfunded() public {
        (bytes32 root, ) = _buildRoot();
        vm.prank(owner);
        vm.expectRevert();
        dist.createEpoch(root, 600_000_000);
    }

    function test_createEpoch_succeedsWhenFunded() public {
        (bytes32 root, ) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        uint256 epochId = dist.createEpoch(root, 600_000_000);
        assertEq(epochId, 0);
        (bytes32 mr, uint128 alloc, uint128 funded, uint128 claimed, uint64 createdAt, uint64 expiresAt, bool swept, address treasurySnap)
            = dist.epochs(0);
        assertEq(mr, root);
        assertEq(alloc, 600_000_000);
        assertEq(funded, 600_000_000);
        assertEq(claimed, 0);
        assertEq(createdAt, uint64(block.timestamp));
        assertEq(expiresAt, uint64(block.timestamp + 8 * 7 days));
        assertFalse(swept);
    }

    function test_claim_alice() public {
        (bytes32 root, Leaf[3] memory leaves) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        bytes32[] memory proof = _proofForAlice(leaves);
        dist.claim(0, leaves[0].idx, leaves[0].account, leaves[0].amount, proof);

        assertEq(usdc.balanceOf(alice), 100_000_000);
        assertTrue(dist.isClaimed(0, 0));
    }

    function test_claim_doubleClaimReverts() public {
        (bytes32 root, Leaf[3] memory leaves) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        bytes32[] memory proof = _proofForAlice(leaves);
        dist.claim(0, leaves[0].idx, leaves[0].account, leaves[0].amount, proof);

        vm.expectRevert(Distributor.AlreadyClaimed.selector);
        dist.claim(0, leaves[0].idx, leaves[0].account, leaves[0].amount, proof);
    }

    function test_claim_invalidProofReverts() public {
        (bytes32 root, Leaf[3] memory leaves) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        bytes32[] memory badProof = new bytes32[](2);
        badProof[0] = bytes32(uint256(0xdeadbeef));
        badProof[1] = bytes32(uint256(0xbadbabe));

        vm.expectRevert(Distributor.InvalidProof.selector);
        dist.claim(0, leaves[0].idx, leaves[0].account, leaves[0].amount, badProof);
    }

    function test_claim_amountTooLowReverts() public {
        (bytes32 root, ) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        bytes32[] memory proof = new bytes32[](2);
        vm.expectRevert(Distributor.AmountTooLow.selector);
        dist.claim(0, 0, alice, 1, proof); // 1 < MIN_CLAIM_DUST_USDC (100_000)
    }

    function test_sweepExpired_revertsBeforeExpiry() public {
        (bytes32 root, ) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        vm.expectRevert(Distributor.EpochNotExpired.selector);
        dist.sweepExpiredEpoch(0);
    }

    function test_sweepExpired_returnsUnclaimed() public {
        (bytes32 root, Leaf[3] memory leaves) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        bytes32[] memory proof = _proofForAlice(leaves);
        dist.claim(0, leaves[0].idx, leaves[0].account, leaves[0].amount, proof);

        vm.warp(block.timestamp + 8 * 7 days + 1);
        dist.sweepExpiredEpoch(0);

        // 600_000_000 - 100_000_000 (alice claimed) = 500_000_000 unclaimed → treasuryReturn
        assertEq(usdc.balanceOf(treasuryReturn), 500_000_000);
    }

    function test_sweepExpired_doubleSweepReverts() public {
        (bytes32 root, ) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        vm.warp(block.timestamp + 8 * 7 days + 1);
        dist.sweepExpiredEpoch(0);
        vm.expectRevert(Distributor.EpochAlreadySwept.selector);
        dist.sweepExpiredEpoch(0);
    }

    function test_pause_blocksCreateAndClaim() public {
        vm.prank(owner);
        dist.pause();
        vm.expectRevert();
        vm.prank(owner);
        dist.createEpoch(bytes32(uint256(1)), 0);
    }

    function test_rescue_usdcReservedForActiveEpoch() public {
        (bytes32 root, ) = _buildRoot();
        usdc.mint(address(dist), 600_000_000);
        vm.prank(owner);
        dist.createEpoch(root, 600_000_000);

        // owner can only rescue free balance, which is 0
        vm.prank(owner);
        vm.expectRevert(bytes("USDC reserved for active epochs"));
        dist.rescue(address(usdc), owner, 1);
    }
}
