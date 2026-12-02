// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {IERC20, SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

// The V5 implementation remains frozen for reproducible release builds.
contract EditionChamberV2 is ERC721Enumerable, ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public constant RETIREMENT = 0x000000000000000000000000000000000000dEaD;
    IERC20 public immutable token;
    address public immutable creator;
    address public immutable funder;
    uint256 public immutable cap;
    uint256 public immutable cost;
    uint16 public immutable redemptionBps;
    string public artwork;

    uint256 public lifetimeMints;
    uint256 public redeemed;
    uint256 public totalRetired;
    uint256 public redemptionPool;
    uint256 public rewardLiability;
    uint256 public rewardPerEdition;
    mapping(address => uint256) private checkpoint;
    mapping(address => uint256) private credit;

    event Retired(address indexed holder, uint256 indexed edition, uint256 tokens);
    event Booked(uint256 redemption, uint256 rewards);
    event RewardClaimed(address indexed holder, uint256 hype);
    event Redeemed(address indexed holder, uint256 indexed edition, uint256 hype);

    constructor(address asset,address owner,address source,uint256 slots,uint256 price,uint16 floorBps,string memory image)
        ERC721("Wellspring Edition","EDITION") {
        require(asset.code.length != 0 && owner != address(0) && source != address(0), "invalid binding");
        IERC20 launchToken = IERC20(asset);
        uint256 accessible = launchToken.totalSupply() - launchToken.balanceOf(RETIREMENT) - launchToken.balanceOf(address(this));
        require(slots != 0 && price != 0 && slots <= accessible / price, "unreachable edition cap");
        require(floorBps <= 10000 && bytes(image).length != 0 && bytes(image).length <= 2048, "invalid edition terms");
        token = IERC20(asset);
        creator = owner;
        funder = source;
        cap = slots;
        cost = price;
        redemptionBps = floorBps;
        artwork = image;
    }

    function tokenURI(uint256 edition) public view override returns(string memory) {
        _requireOwned(edition);
        bytes memory metadata = abi.encodePacked('{"name":"Wellspring Edition #',Strings.toString(edition),
            '","image":"',Strings.escapeJSON(artwork),'"}');
        return string.concat("data:application/json;base64,", Base64.encode(metadata));
    }

    function editionVersion() external pure returns(uint256) { return 2; }
    function remainingSlots() public view returns(uint256) { return cap - redeemed; }
    function isOpen() external view returns(bool) { return redeemed < cap; }
    function redemptionQuote() public view returns(uint256) {
        uint256 slots = remainingSlots();
        return slots == 0 ? 0 : redemptionPool / slots;
    }

    function mint() external nonReentrant returns(uint256 edition) {
        require(lifetimeMints < cap, "all editions minted");
        uint256 beforeBalance = token.balanceOf(RETIREMENT);
        token.safeTransferFrom(msg.sender,RETIREMENT,cost);
        uint256 retired = token.balanceOf(RETIREMENT) - beforeBalance;
        require(retired == cost, "retirement mismatch");
        totalRetired += retired;
        edition = ++lifetimeMints;
        _safeMint(msg.sender,edition);
        emit Retired(msg.sender,edition,retired);
    }

    function deposit() external payable {
        require(msg.sender == funder && redeemed < cap, "invalid funding");
        uint256 active = lifetimeMints - redeemed;
        uint256 rewards;
        if (active != 0) {
            uint256 perEdition = (msg.value - msg.value * redemptionBps / 10000) / active;
            rewardPerEdition += perEdition;
            rewards = perEdition * active;
        }
        rewardLiability += rewards;
        redemptionPool += msg.value - rewards;
        emit Booked(msg.value - rewards,rewards);
    }

    function claimable(address owner) public view returns(uint256) {
        return credit[owner] + balanceOf(owner) * (rewardPerEdition - checkpoint[owner]);
    }
    function _settle(address owner) private {
        credit[owner] = claimable(owner);
        checkpoint[owner] = rewardPerEdition;
    }
    function _update(address to,uint256 edition,address auth) internal override returns(address) {
        require(to != address(this) && to != RETIREMENT, "unreachable holder");
        address from = _ownerOf(edition);
        if (from != address(0)) _settle(from);
        if (to != address(0) && to != from) _settle(to);
        return super._update(to,edition,auth);
    }

    event PayoutDestination(address indexed holder,address indexed recipient,uint256 hype);
    function claim() external nonReentrant { _claim(payable(msg.sender)); }
    function claimTo(address payable recipient) external nonReentrant { _claim(recipient); }
    function _claim(address payable recipient) private {
        _checkRecipient(recipient);
        _settle(msg.sender);
        uint256 amount = credit[msg.sender];
        require(amount != 0, "no rewards");
        credit[msg.sender] = 0;
        rewardLiability -= amount;
        _send(recipient,amount);
        emit RewardClaimed(msg.sender,amount);
    }
    function redeem(uint256 edition,uint256 minimum) external nonReentrant {
        _redeem(edition,minimum,payable(msg.sender));
    }
    function redeemTo(uint256 edition,uint256 minimum,address payable recipient) external nonReentrant {
        _redeem(edition,minimum,recipient);
    }
    function _redeem(uint256 edition,uint256 minimum,address payable recipient) private {
        _checkRecipient(recipient);
        require(ownerOf(edition) == msg.sender, "owner only");
        uint256 amount = redemptionQuote();
        require(amount >= minimum, "quote changed");
        _burn(edition);
        ++redeemed;
        redemptionPool -= amount;
        if (amount != 0) _send(recipient,amount);
        emit Redeemed(msg.sender,edition,amount);
    }
    function _checkRecipient(address recipient) private view {
        require(recipient != address(0) && recipient != address(this) && recipient != RETIREMENT, "invalid payout destination");
    }
    function _send(address payable recipient,uint256 amount) private {
        (bool ok,) = recipient.call{value:amount}("");
        require(ok,"HYPE transfer failed");
        emit PayoutDestination(msg.sender,recipient,amount);
    }
}

contract EditionFactoryV2 {
    function create(address token,address creator,address funder,bytes calldata terms) external returns(address) {
        (uint256 cap,uint256 cost,uint16 redemptionBps,string memory artwork) =
            abi.decode(terms,(uint256,uint256,uint16,string));
        return address(new EditionChamberV2(token,creator,funder,cap,cost,redemptionBps,artwork));
    }
}
