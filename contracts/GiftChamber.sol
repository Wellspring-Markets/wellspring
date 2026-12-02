// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// One verifier per service. Changing the generation invalidates every outstanding signature,
/// including signatures from an older generation of a subsequently reinstated key.
contract GiftVerifier is EIP712 {
    address public immutable administrator;
    address public signer;
    uint256 public generation = 1;
    event SignerChanged(address indexed signer, uint256 generation);

    constructor(address admin, address initialSigner) EIP712("Wellspring Gift","1") {
        require(admin != address(0) && initialSigner != address(0), "invalid authority");
        administrator = admin;
        signer = initialSigner;
    }

    function rotateSigner(address next) external {
        require(msg.sender == administrator && next != address(0), "invalid rotation");
        signer = next;
        emit SignerChanged(next, ++generation);
    }

    function verifyIdentity(uint256 accountId, string memory handle, uint256 expires, bytes memory signature) external view {
        require(accountId != 0 && bytes(handle).length > 0 && bytes(handle).length <= 15, "invalid identity");
        require(block.timestamp < expires && expires <= block.timestamp + 10 minutes, "stale identity");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(
            keccak256("Identity(uint256 accountId,string handle,uint256 expires,uint256 generation)"),
            accountId, keccak256(bytes(handle)), expires, generation
        )));
        require(ECDSA.recover(digest, signature) == signer, "unverified identity");
    }
}

/// The budget applies the share once. Only its already apportioned HYPE enters the gift ledger.
contract GiftChamber is EIP712 {
    GiftVerifier public immutable verifier;
    address public immutable publisher;
    address public immutable token;
    address public immutable creator;
    address public immutable budget;
    uint256 public immutable accountId;
    string public launchHandle;
    uint256 public immutable deadline;
    uint256 public immutable launchBlock;

    address public recipient;
    bool public expired;
    uint256 public nonce;
    uint256 public pending;
    uint256 public totalReceived;
    uint256 public totalRecipientCredit;
    uint256 public withdrawn;
    uint256 public holderFunding;
    uint256 public holderPaid;
    mapping(address => uint256) public credit;
    struct Epoch { uint256 funded; uint256 paid; bytes32 root; bool rolled; }
    mapping(uint256 => Epoch) public epochs;
    uint256[] public fundedWeeks;
    mapping(uint256 => mapping(address => bool)) public claimed;

    event Allocated(uint256 amount);
    event WalletDesignated(address indexed wallet, uint256 indexed nonce, uint256 released);
    event Withdrawn(address indexed wallet, address indexed to, uint256 amount);
    event Expired(uint256 pendingReleased);
    event Funded(uint256 indexed week, uint256 amount);
    event Published(uint256 indexed week, bytes32 root);
    event Rolled(uint256 indexed week, uint256 indexed newWeek, uint256 amount);
    event HolderClaimed(uint256 indexed week, address indexed holder, address indexed to, uint256 amount);

    constructor(address asset, address owner, address source, GiftVerifier authority, address rootPublisher,
        uint256 id, string memory handle, uint256 identityExpiry, bytes memory signature) EIP712("Wellspring Gift","1") {
        require(asset != address(0) && owner != address(0) && source != address(0), "invalid launch");
        require(rootPublisher != address(0), "invalid terms");
        authority.verifyIdentity(id,handle,identityExpiry,signature);
        token = asset;
        creator = owner;
        budget = source;
        verifier = authority;
        publisher = rootPublisher;
        accountId = id;
        launchHandle = handle;
        deadline = block.timestamp + 7 days;
        launchBlock = block.number;
    }

    function isOpen() external pure returns (bool) { return true; }

    function deposit() public payable {
        require(msg.sender == budget, "budget only");
        if (recipient == address(0) && !expired && block.timestamp >= deadline) finalizeExpiry();
        totalReceived += msg.value;
        if (recipient != address(0)) {
            credit[recipient] += msg.value;
            totalRecipientCredit += msg.value;
        } else if (expired) {
            holderFunding += msg.value;
            _fund(msg.value);
        } else pending += msg.value;
        emit Allocated(msg.value);
    }

    function designate(address wallet, uint256 expires, bytes calldata signature) external {
        require(!expired && (recipient != address(0) || block.timestamp < deadline), "acceptance closed");
        require(wallet != address(0) && wallet != address(this), "invalid wallet");
        require(block.timestamp < expires && expires <= block.timestamp + 10 minutes, "stale proof");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(
            keccak256("WalletProof(uint256 accountId,address wallet,uint256 nonce,uint256 expires,uint256 generation)"),
            accountId,wallet,nonce,expires,verifier.generation()
        )));
        require(ECDSA.recover(digest,signature) == verifier.signer(), "invalid proof");
        uint256 released = pending;
        pending = 0;
        recipient = wallet;
        credit[wallet] += released;
        totalRecipientCredit += released;
        emit WalletDesignated(wallet,nonce++,released);
    }

    function withdraw(address payable to) external {
        uint256 amount = credit[msg.sender];
        require(amount != 0, "no credit");
        credit[msg.sender] = 0;
        totalRecipientCredit -= amount;
        withdrawn += amount;
        _send(to,amount);
        emit Withdrawn(msg.sender,to,amount);
    }

    function finalizeExpiry() public {
        require(recipient == address(0) && !expired && block.timestamp >= deadline, "cannot expire");
        expired = true;
        uint256 amount = pending;
        pending = 0;
        holderFunding += amount;
        _fund(amount);
        emit Expired(amount);
    }

    function weekStart() public view returns (uint256) { return block.timestamp - (block.timestamp - 4 days) % 7 days; }
    function fundedWeekCount() external view returns (uint256) { return fundedWeeks.length; }

    function _fund(uint256 amount) private {
        if (amount == 0) return;
        uint256 week = weekStart();
        if (epochs[week].funded == 0) fundedWeeks.push(week);
        epochs[week].funded += amount;
        emit Funded(week,amount);
    }

    /// The Wellspring publisher attests to holder token-seconds or to a zero-weight rollover.
    function settleWeek(uint256 week, bytes32 root) external {
        require(msg.sender == publisher, "publisher only");
        Epoch storage epoch = epochs[week];
        require(week < weekStart() && epoch.funded != 0 && !epoch.rolled && epoch.root == 0, "unavailable week");
        if (root == bytes32(0)) {
            epoch.rolled = true;
            _fund(epoch.funded);
            emit Rolled(week,weekStart(),epoch.funded);
        } else {
            epoch.root = root;
            emit Published(week,root);
        }
    }

    function claim(uint256 week, uint256 amount, bytes32[] calldata proof, address payable to) external {
        Epoch storage epoch = epochs[week];
        require(amount > 0 && !claimed[week][msg.sender] && epoch.root != 0, "no claim");
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(block.chainid,address(this),week,msg.sender,amount))));
        require(MerkleProof.verifyCalldata(proof,epoch.root,leaf) && amount <= epoch.funded - epoch.paid,"invalid allocation");
        claimed[week][msg.sender] = true;
        epoch.paid += amount;
        holderPaid += amount;
        _send(to,amount);
        emit HolderClaimed(week,msg.sender,to,amount);
    }

    function _send(address payable to,uint256 amount) private {
        require(to != address(0) && to != address(this), "invalid destination");
        (bool ok,) = to.call{value:amount}("");
        require(ok, "HYPE transfer failed");
    }
}

contract GiftChamberFactory {
    GiftVerifier public immutable verifier;
    address public immutable publisher;

    constructor(GiftVerifier authority, address rootPublisher) {
        require(address(authority).code.length != 0 && rootPublisher != address(0), "invalid authorities");
        verifier = authority;
        publisher = rootPublisher;
    }

    function create(address token,address creator,address funder,bytes calldata terms) external returns (address) {
        (uint256 id,string memory handle,uint256 expires,bytes memory signature) =
            abi.decode(terms,(uint256,string,uint256,bytes));
        return address(new GiftChamber(token,creator,funder,verifier,publisher,id,handle,expires,signature));
    }
}
