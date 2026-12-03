// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./Wellspring.sol";

interface IMontraRecipient {
    function recipientOf(bytes32 poolId) external view returns (address);
}

interface IFeeSplitter {
    function distribute() external returns (uint256);
    function owed(address account) external view returns (uint256);
    function collect(address to, uint256 amount) external returns (uint256);
}

// Reuses the deployed strategy's reserve and positive-only LP callback. The original
// direct claim entry cannot collect on a split pool: Montra pays only its splitter.
contract WellspringSplitVault is WellspringVault {
    constructor(address executor) WellspringVault(executor) {}

    function splitter() public view returns (IFeeSplitter) {
        return IFeeSplitter(IMontraRecipient(address(hook)).recipientOf(poolId));
    }

    function distributeFees() public virtual returns (uint256 vaultOwed) {
        IFeeSplitter fees = splitter();
        fees.distribute();
        return fees.owed(address(this));
    }

    function runSplit(Plan calldata p) external returns (uint256 refillTokens, uint256 bought, uint256 refillCost) {
        require(msg.sender == keeper && p.sequence == sequence && block.timestamp <= p.deadline, "stale or unauthorized");
        require(p.liquidity > 0 && p.minBuy > 0 && p.priceLimit > 4295128739, "limits");
        uint256 owed = distributeFees();
        require(owed > 0 && owed >= p.minClaim, "vault share");
        uint256 beforeClaim = address(this).balance;
        uint256 received = splitter().collect(address(this), owed);
        require(received == owed && address(this).balance == beforeClaim + received, "collection");
        sequence++;
        return abi.decode(manager.unlock(abi.encode(received, p)), (uint256, uint256, uint256));
    }
}

contract WellspringV2 {
    IMontra public immutable montra;
    address public immutable keeper;
    address public immutable treasury;
    // Elysium Montra's native-HYPE 2% configuration, no early-buy surcharge.
    uint256 public constant configId = 1;
    uint256 public constant creatorConfigId = 2;
    event FeePolicySet(address indexed token, address indexed creator, uint256 configId, uint16 creatorPremiumBps);
    mapping(address => address) public vaultOf;
    address[] public vaultAt;
    event Launched(address indexed creator, address indexed token, address indexed vault, bytes32 poolId);

    constructor(IMontra factory, address executor, address feeTreasury) {
        require(address(factory).code.length > 0 && executor != address(0) && feeTreasury != address(0));
        montra = factory;
        keeper = executor;
        treasury = feeTreasury;
    }

    function vaultCount() external view returns (uint256) { return vaultAt.length; }

    function launch(Wellspring.Request calldata r) external payable returns (IToken token, address vault) {
        return _launch(r, false);
    }

    // One optional percentage point on buys and sells. The creator receives
    // 48% of Montra's creator stream, which varies after LP fees activate.
    function launchWithCreatorFees(Wellspring.Request calldata r) external payable returns (IToken token, address vault) {
        return _launch(r, true);
    }

    function _newVault(address, bool) internal virtual returns (WellspringSplitVault) {
        return new WellspringSplitVault(keeper);
    }

    function _creatorRecipient(WellspringSplitVault, address creator) internal view virtual returns (address) {
        return creator;
    }

    function _launch(Wellspring.Request calldata r, bool payCreator) internal returns (IToken token, address vault) {
        require(msg.value == montra.launchFee() + r.firstBuy && (r.firstBuy == 0 || r.minFirstBuy > 0), "launch value or minimum");
        WellspringSplitVault instance = _newVault(msg.sender, payCreator);
        vault = address(instance);
        IMontra.Launch memory p;
        p.name = r.name;
        p.symbol = r.symbol;
        p.metadataURI = r.metadataURI;
        p.profile = r.profile;
        p.configId = payCreator ? creatorConfigId : configId;
        p.supply = 1_000_000_000 ether;
        p.salt = keccak256(abi.encode(msg.sender, r.salt));
        // A treasury launching its own token owns both slots. Montra requires unique recipients.
        address recipient = payCreator ? _creatorRecipient(instance, msg.sender) : address(0);
        bool separateCreator = payCreator && recipient != treasury;
        uint256 count = separateCreator ? 3 : 2;
        p.feeRecipients = new address[](count);
        p.feeShares = new uint16[](count);
        p.feeRecipients[0] = treasury;
        p.feeRecipients[1] = vault;
        if (payCreator) {
            p.feeShares[0] = separateCreator ? 2400 : 7200;
            p.feeShares[1] = 2800;
            if (separateCreator) {
                p.feeRecipients[2] = recipient;
                p.feeShares[2] = 4800;
            }
        } else {
            p.feeShares[0] = 4000;
            p.feeShares[1] = 6000;
        }
        p.firstBuyAmount = r.firstBuy;
        p.firstBuyMinOut = r.minFirstBuy;
        bytes32 id;
        (token, id) = montra.launch{value:msg.value}(p);
        instance.bind(token, id);
        vaultOf[address(token)] = vault;
        vaultAt.push(vault);
        if (r.firstBuy > 0) {
            uint256 received = token.balanceOf(address(this));
            require(received >= r.minFirstBuy && token.transfer(msg.sender, received));
        }
        emit FeePolicySet(address(token), msg.sender, p.configId, payCreator ? 100 : 0);
        emit Launched(msg.sender, address(token), vault, id);
    }
}
