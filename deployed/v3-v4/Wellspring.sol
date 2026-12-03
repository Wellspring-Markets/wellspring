// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }
struct Swap { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }
struct Position { int24 lower; int24 upper; int256 liquidityDelta; bytes32 salt; }

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey calldata key, Swap calldata params, bytes calldata data) external returns (int256 delta);
    function modifyLiquidity(PoolKey calldata key, Position calldata position, bytes calldata data) external returns (int256 delta, int256 fees);
    function take(address currency, address recipient, uint256 amount) external;
    function sync(address currency) external;
    function settle() external payable returns (uint256);
}
interface IHook {
    function poolKey(bytes32 id) external view returns (PoolKey memory);
    function poolManager() external view returns (IPoolManager);
    function claim(bytes32 poolId, address recipient) external returns (uint256);
}
interface IToken {
    function hook() external view returns (IHook);
    function poolId() external view returns (bytes32);
    function balanceOf(address holder) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}
interface IMontra {
    struct Socials { string telegram; string twitter; string discord; string website; string extra; }
    struct Profile { string logo; string description; Socials socials; }
    struct Permit { uint256 deadline; uint8 v; bytes32 r; bytes32 s; }
    struct Launch {
        string name; string symbol; string metadataURI; Profile profile; uint256 configId;
        uint256 supply; bytes32 salt; address[] feeRecipients; uint16[] feeShares;
        uint256 firstBuyAmount; uint256 firstBuyMinOut; Permit permit;
    }
    function launch(Launch calldata p) external payable returns (IToken token, bytes32 poolId);
    function launchFee() external view returns (uint256);
}

contract TokenReserve {}

contract WellspringVault {
    uint256 public constant TARGET = 40_000_000 ether;
    address public immutable reserve = address(new TokenReserve());
    address public immutable launcher = msg.sender;
    address public immutable keeper;
    IToken public token;
    IHook public hook;
    IPoolManager public manager;
    bytes32 public poolId;
    uint256 public sequence;
    uint128 public lockedLiquidity;

    struct Plan { uint256 sequence; uint128 liquidity; uint256 minClaim; uint256 minBuy; uint256 minRefill; uint160 priceLimit; uint256 deadline; }
    event Cycle(uint256 indexed sequence, uint256 claimed, uint256 refillCost, uint256 reserveTokens,
        uint256 buyCost, uint256 bought, int128 lpHypeDelta, int128 lpTokenDelta, uint128 liquidityAdded);

    constructor(address executor) { keeper = executor; }
    receive() external payable {}

    function bind(IToken asset, bytes32 id) external {
        require(msg.sender == launcher && address(token) == address(0));
        IHook venue = asset.hook();
        PoolKey memory key = venue.poolKey(id);
        require(asset.poolId() == id && key.currency0 == address(0) && key.currency1 == address(asset)
            && key.tickSpacing == 200 && key.hooks == address(venue) && keccak256(abi.encode(key)) == id, "unsupported pool");
        token = asset;
        hook = venue;
        manager = venue.poolManager();
        poolId = id;
    }

    function run(Plan calldata p) external returns (uint256 refillTokens, uint256 bought, uint256 refillCost) {
        require(msg.sender == keeper && p.sequence == sequence && block.timestamp <= p.deadline, "stale or unauthorized");
        require(p.liquidity > 0 && p.minBuy > 0 && p.priceLimit > 4295128739, "limits");
        uint256 beforeClaim = address(this).balance;
        uint256 claimed = hook.claim(poolId, address(this));
        require(claimed > 0 && claimed >= p.minClaim && address(this).balance == beforeClaim + claimed, "claim");
        sequence++;
        return abi.decode(manager.unlock(abi.encode(claimed, p)), (uint256, uint256, uint256));
    }

    // A separate call frame lets an unaffordable exact-gap buy roll back before buying with the capped input.
    function buy(PoolKey calldata key, int256 amount, uint256 cap, uint160 priceLimit, address to)
        external returns (uint256 spent, uint256 received)
    {
        require(msg.sender == address(this));
        int256 delta = manager.swap(key, Swap(true, amount, priceLimit), "");
        int128 nativeDelta = int128(delta >> 128);
        int128 tokenDelta = int128(delta);
        require(nativeDelta < 0 && tokenDelta > 0);
        spent = uint128(-nativeDelta);
        received = uint128(tokenDelta);
        require(spent <= cap && (amount > 0 ? received == uint256(amount) : spent == uint256(-amount)), "partial buy");
        manager.settle{value:spent}();
        manager.take(address(token), to, received);
    }

    // New vault versions can pair additional HYPE with the engine's token buy.
    function _extraForLiquidity(uint256) internal view virtual returns (uint256) { return 0; }
    function _fundLiquidity(uint256, uint256) internal virtual {}

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager));
        (uint256 claimed, Plan memory p) = abi.decode(data, (uint256, Plan));
        PoolKey memory key = hook.poolKey(poolId);
        uint256 held = token.balanceOf(reserve);
        uint256 cap = claimed / 4;
        uint256 refillCost;
        uint256 refillTokens;
        if (held < TARGET && cap > 0) {
            uint256 gap = TARGET - held;
            try this.buy(key, int256(gap), cap, p.priceLimit, reserve) returns (uint256 cost, uint256 received) {
                (refillCost, refillTokens) = (cost, received);
            } catch {
                (refillCost, refillTokens) = this.buy(key, -int256(cap), cap, p.priceLimit, reserve);
                require(refillTokens <= gap);
            }
        }
        require(refillTokens >= p.minRefill, "reserve slippage");
        uint256 extra = _extraForLiquidity(claimed - refillCost);
        uint256 budget = (claimed - refillCost + extra) / 2;
        (uint256 buyCost, uint256 bought) = this.buy(key, -int256(budget), budget, p.priceLimit, address(this));
        require(bought >= p.minBuy, "buy slippage");
        // The vault always owns this native v4 position. It only ever submits a positive delta.
        (int256 delta,) = manager.modifyLiquidity(key, Position(-887200, 887200, int256(uint256(p.liquidity)), 0), "");
        int128 hypeDelta = int128(delta >> 128);
        int128 tokenDelta = int128(delta);
        if (hypeDelta < 0) {
            uint256 nativeDue = uint128(-hypeDelta);
            _fundLiquidity(nativeDue, extra);
            manager.settle{value:nativeDue}();
        }
        if (hypeDelta > 0) manager.take(address(0), address(this), uint128(hypeDelta));
        if (tokenDelta < 0) {
            manager.sync(address(token));
            require(token.transfer(address(manager), uint128(-tokenDelta)));
            manager.settle();
        }
        if (tokenDelta > 0) manager.take(address(token), address(this), uint128(tokenDelta));
        lockedLiquidity += p.liquidity;
        emit Cycle(p.sequence, claimed, refillCost, refillTokens, buyCost, bought, hypeDelta, tokenDelta, p.liquidity);
        return abi.encode(refillTokens, bought, refillCost);
    }
}

contract Wellspring {
    IMontra public immutable montra;
    address public immutable keeper;
    uint256 public immutable configId;
    mapping(address => address) public vaultOf;
    address[] public vaultAt;
    function vaultCount() external view returns (uint256) { return vaultAt.length; }
    event Launched(address indexed creator, address indexed token, address indexed vault, bytes32 poolId);

    constructor(IMontra factory, uint256 nativeTier, address executor) {
        require(address(factory).code.length > 0 && executor != address(0));
        montra = factory;
        configId = nativeTier;
        keeper = executor;
    }

    struct Request {
        string name; string symbol; string metadataURI; IMontra.Profile profile;
        bytes32 salt; uint256 firstBuy; uint256 minFirstBuy;
    }
    function launch(Request calldata r) external payable returns (IToken token, address vault) {
        require(msg.value == montra.launchFee() + r.firstBuy && (r.firstBuy == 0 || r.minFirstBuy > 0), "launch value or minimum");
        WellspringVault instance = new WellspringVault(keeper);
        IMontra.Launch memory p;
        p.name = r.name;
        p.symbol = r.symbol;
        p.metadataURI = r.metadataURI;
        p.profile = r.profile;
        p.configId = configId;
        p.supply = 1_000_000_000 ether;
        p.salt = keccak256(abi.encode(msg.sender, r.salt));
        p.feeRecipients = new address[](1);
        p.feeRecipients[0] = address(instance);
        p.feeShares = new uint16[](1);
        p.feeShares[0] = 10000;
        p.firstBuyAmount = r.firstBuy;
        p.firstBuyMinOut = r.minFirstBuy;
        bytes32 id;
        (token, id) = montra.launch{value:msg.value}(p);
        instance.bind(token, id);
        vault = address(instance);
        vaultOf[address(token)] = vault;
        vaultAt.push(vault);
        if (r.firstBuy > 0) {
            uint256 received = token.balanceOf(address(this));
            require(received >= r.minFirstBuy && token.transfer(msg.sender, received));
        }
        emit Launched(msg.sender, address(token), vault, id);
    }
}
