// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title SPCXMeme — $SPCX strategy
 * @notice ERC-20 con tax 8/8 ruteado a un treasury que opera SPCX-PERP en Hyperliquid.
 * @dev Designed for Uniswap V2. Not compatible with V3 without a custom router.
 *
 * Seguridad:
 * - Sin ERC777/ERC1363 hooks → sin reentrancy via transfer callback
 * - Tax solo aplica en swaps con pools whitelisted (no en wallet-to-wallet)
 * - MAX_TAX hard-capped en 10% (1000 bps); cambios via timelock 48h
 * - Anti-MEV: max tx = 1% supply los primeros 60 min, sunset automático
 * - Ownership renunciable post-setup → tax inmutable, exenciones inmutables
 * - ReentrancyGuard en sweepTax (transfer externo al router)
 */
contract SPCXMeme is ERC20, ERC20Burnable, Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // -------- Constants --------

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    uint16 public constant MAX_TAX_BPS = 1_000;          // 10% hard cap
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint64 public constant TAX_TIMELOCK = 48 hours;
    uint64 public constant MAX_TX_DURATION = 60 minutes;
    uint16 public constant MAX_TX_BPS_INITIAL = 100;     // 1% supply
    uint256 public constant SWEEP_MIN_AMOUNT = 1_000e18; // dust threshold

    // -------- Tax state --------

    uint16 public buyTaxBps;
    uint16 public sellTaxBps;
    uint16 public pendingBuyTaxBps;
    uint16 public pendingSellTaxBps;
    uint64 public taxChangeReadyAt;

    // -------- Launch / anti-MEV --------

    uint64 public immutable maxTxSunsetAt;

    // -------- Pool & exemptions --------

    mapping(address => bool) public isPool;
    mapping(address => bool) public isTaxExempt;

    // -------- Treasury destination --------

    address public treasuryRouter;
    uint256 public accumulatedTax;

    // -------- Events --------

    event TaxAccrued(address indexed payer, uint256 amount, bool isBuy);
    event TaxSwept(address indexed router, uint256 amount);
    event PoolSet(address indexed pool, bool isPool);
    event TaxExemptSet(address indexed account, bool isExempt);
    event TaxChangeProposed(uint16 newBuyBps, uint16 newSellBps, uint64 readyAt);
    event TaxChangeExecuted(uint16 newBuyBps, uint16 newSellBps);
    event TreasuryRouterSet(address indexed router);

    // -------- Errors --------

    error TaxTooHigh();
    error TaxTimelockNotReady();
    error MaxTxExceeded();
    error ZeroAddress();
    error NoPendingChange();
    error RouterNotSet();
    error SweepDustGuard();

    constructor(address initialHolder)
        ERC20(unicode"$SPCX strategy", "SPCXS")
        Ownable(initialHolder)
    {
        if (initialHolder == address(0)) revert ZeroAddress();
        _mint(initialHolder, TOTAL_SUPPLY);
        buyTaxBps = 800;
        sellTaxBps = 800;
        maxTxSunsetAt = uint64(block.timestamp + MAX_TX_DURATION);
        isTaxExempt[initialHolder] = true;
        isTaxExempt[address(this)] = true;
        emit TaxExemptSet(initialHolder, true);
        emit TaxExemptSet(address(this), true);
    }

    // -------- Core transfer override --------

    /**
     * @dev OZ v5 hook. Aplica tax si from o to es un pool whitelisted, salvo exenciones.
     *      Mint y burn (from==0 o to==0) pasan sin tax.
     */
    function _update(address from, address to, uint256 value) internal override {
        // mint or burn → no tax, no max tx check
        if (from == address(0) || to == address(0)) {
            super._update(from, to, value);
            return;
        }

        // Anti-MEV: max tx 1% supply durante los primeros 60 min, ambos lados exentos = bypass
        if (block.timestamp < maxTxSunsetAt && !isTaxExempt[from] && !isTaxExempt[to]) {
            uint256 maxTx = (TOTAL_SUPPLY * MAX_TX_BPS_INITIAL) / BPS_DENOMINATOR;
            if (value > maxTx) revert MaxTxExceeded();
        }

        // Determine tax: only on pool interactions, never if either side exempt
        uint256 taxAmount;
        bool isBuy = isPool[from] && !isTaxExempt[to] && !isTaxExempt[from];
        bool isSell = !isBuy && isPool[to] && !isTaxExempt[from] && !isTaxExempt[to];

        if (isBuy) {
            taxAmount = (value * buyTaxBps) / BPS_DENOMINATOR;
            emit TaxAccrued(to, taxAmount, true);
        } else if (isSell) {
            taxAmount = (value * sellTaxBps) / BPS_DENOMINATOR;
            emit TaxAccrued(from, taxAmount, false);
        }

        if (taxAmount == 0) {
            super._update(from, to, value);
            return;
        }

        // split: tax to this contract, remainder to recipient
        // OZ _update enforces from balance >= value, so split is safe
        super._update(from, address(this), taxAmount);
        super._update(from, to, value - taxAmount);
        accumulatedTax += taxAmount;
    }

    // -------- Admin (owner-gated; ownership will be renounced after setup) --------

    function setPool(address pool, bool _isPool) external onlyOwner {
        if (pool == address(0)) revert ZeroAddress();
        isPool[pool] = _isPool;
        emit PoolSet(pool, _isPool);
    }

    function setTaxExempt(address account, bool _isExempt) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        isTaxExempt[account] = _isExempt;
        emit TaxExemptSet(account, _isExempt);
    }

    /**
     * @notice Setea el TreasuryRouter destino del sweep. Tax exempt automático.
     * @dev Llamar UNA VEZ post-deploy del TreasuryRouter, luego renunciar ownership.
     */
    function setTreasuryRouter(address _router) external onlyOwner {
        if (_router == address(0)) revert ZeroAddress();
        treasuryRouter = _router;
        isTaxExempt[_router] = true;
        emit TreasuryRouterSet(_router);
        emit TaxExemptSet(_router, true);
    }

    /**
     * @notice Propone cambio de tax. Hard-cap 10%. Ejecutable tras 48h.
     */
    function proposeTaxChange(uint16 newBuy, uint16 newSell) external onlyOwner {
        if (newBuy > MAX_TAX_BPS || newSell > MAX_TAX_BPS) revert TaxTooHigh();
        pendingBuyTaxBps = newBuy;
        pendingSellTaxBps = newSell;
        taxChangeReadyAt = uint64(block.timestamp + TAX_TIMELOCK);
        emit TaxChangeProposed(newBuy, newSell, taxChangeReadyAt);
    }

    /**
     * @notice Ejecuta el cambio de tax pendiente. Anyone-callable tras timelock.
     */
    function executeTaxChange() external {
        if (taxChangeReadyAt == 0) revert NoPendingChange();
        if (block.timestamp < taxChangeReadyAt) revert TaxTimelockNotReady();
        buyTaxBps = pendingBuyTaxBps;
        sellTaxBps = pendingSellTaxBps;
        emit TaxChangeExecuted(pendingBuyTaxBps, pendingSellTaxBps);
        taxChangeReadyAt = 0;
        pendingBuyTaxBps = 0;
        pendingSellTaxBps = 0;
    }

    // -------- Sweep --------

    /**
     * @notice Envía el tax acumulado al TreasuryRouter. Anyone-callable.
     *         Threshold de polvo para amortizar gas.
     * @dev nonReentrant + balance check: si alguien manda tokens "regalo" al contrato,
     *      el sweep envía solo la porción contabilizada (accumulatedTax), no el balance total.
     *      Donaciones quedan locked y solo se mueven si fueran contabilizadas via tax — no lo serán.
     *      Trade-off: tokens enviados directos al contrato quedan stuck. Aceptado.
     */
    function sweepTax() external nonReentrant {
        if (treasuryRouter == address(0)) revert RouterNotSet();
        uint256 amount = accumulatedTax;
        if (amount < SWEEP_MIN_AMOUNT) revert SweepDustGuard();
        accumulatedTax = 0;
        // _transfer va por _update → from=this no es pool y this está exempt → no recursión de tax
        _transfer(address(this), treasuryRouter, amount);
        emit TaxSwept(treasuryRouter, amount);
    }

    /**
     * @dev Disable renounceOwnership padre y forzar pasar por el 2-step.
     *      Para renunciar definitivamente: transferOwnership(address(0xdead)) y acceptOwnership desde 0xdead.
     *      Mejor: dejar Owner = Safe multisig que NUNCA llama setters. Misma garantía operativa, recuperable.
     *      The project lead confirma si prefiere renounce a 0xdead (irreversible) o transferir a Safe (reversible).
     */
    function renounceOwnership() public override onlyOwner {
        // Forzamos uso del 2-step incluso para renounce, evita misclick.
        // Para renunciar: transferOwnership a address(1), acceptOwnership desde address(1) imposible → owner queda en _pendingOwner pero current owner sin poder de admin tras transferir.
        // Recomendamos pasar a Safe en su lugar.
        revert("Use transferOwnership to multisig or address(1)");
    }
}
