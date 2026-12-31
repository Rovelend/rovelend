// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Two-key authorization
/// @notice One owner wallet plus one ML-DSA-65 (FIPS 204) key. A protected action needs a transaction from the wallet and
///         a signature from the key.
/// @dev X Layer's precompile checks the signatures; on a chain without it nothing verifies. Losing the wallet, or losing
///      the key without recovery, is final.
abstract contract QuantumAuth {
    /// @notice ML-DSA-65 verifier of X Layer. Input: public key, signature, message. Output: a word, 1 if valid.
    address public constant ML_DSA_65 = 0x786C617965720000000000000000000000000100;
    uint256 public constant PUBLIC_KEY_LENGTH = 1_952;
    uint256 public constant SIGNATURE_LENGTH = 3_309;
    uint256 public constant MIN_RECOVERY_DELAY = 14 days;
    uint256 public constant MAX_RECOVERY_DELAY = 365 days;

    bytes32 internal constant DOMAIN = keccak256("Rovelend Quantum v1");
    bytes32 internal constant REGISTER_TYPEHASH = keccak256("Register(uint256 recoveryDelay)");
    bytes32 internal constant ROTATE_TYPEHASH = keccak256("Rotate(bytes32 newKeyHash,uint256 deadline)");
    bytes32 internal constant ACCEPT_TYPEHASH = keccak256("Accept()");
    bytes32 internal constant CANCEL_TYPEHASH = keccak256("CancelRecovery(bytes32 pendingKeyHash)");

    address public owner;
    /// @notice keccak256 of the ML-DSA-65 public key. Zero until a key is registered.
    bytes32 public keyHash;
    /// @notice Goes up with every accepted signature of the key.
    uint256 public nonce;
    /// @notice 0: the key can never be replaced without its own signature.
    uint256 public recoveryDelay;
    bytes32 public pendingKeyHash;
    uint256 public recoveryReadyAt;

    event KeyRegistered(address indexed owner, bytes32 indexed keyHash, uint256 recoveryDelay);
    event KeyReplaced(bytes32 indexed previousKeyHash, bytes32 indexed newKeyHash);
    event RecoveryRequested(bytes32 indexed newKeyHash, uint256 readyAt);
    event RecoveryCancelled(bytes32 indexed newKeyHash);

    error NotOwner();
    error AlreadyRegistered();
    error NotRegistered();
    error InvalidRecoveryDelay();
    error Expired();
    error WrongKey();
    error InvalidSignature();
    error RecoveryDisabled();
    error RecoveryPending();
    error NoRecovery();
    error RecoveryNotReady(uint256 readyAt);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // ------------------------------------------------------------------ keys

    /// @notice Replaces the key. Needs the wallet, the current key, and proof that the new key works.
    function rotateKey(
        uint256 deadline,
        bytes calldata publicKey,
        bytes calldata signature,
        bytes calldata newPublicKey,
        bytes calldata newSignature
    ) external onlyOwner {
        bytes32 newKeyHash = keccak256(newPublicKey);
        _verify(acceptDigest(newKeyHash), newPublicKey, newSignature);
        _authorize(keccak256(abi.encode(ROTATE_TYPEHASH, newKeyHash, deadline)), deadline, publicKey, signature);
        _replaceKey(newKeyHash);
    }

    /// @notice Starts replacing a lost key with the wallet alone. Any later signature of the current key cancels it.
    function requestRecovery(bytes calldata newPublicKey, bytes calldata newSignature) external onlyOwner {
        if (keyHash == bytes32(0)) revert NotRegistered();
        if (recoveryDelay == 0) revert RecoveryDisabled();
        if (recoveryReadyAt != 0) revert RecoveryPending();
        bytes32 newKeyHash = keccak256(newPublicKey);
        _verify(acceptDigest(newKeyHash), newPublicKey, newSignature);
        pendingKeyHash = newKeyHash;
        recoveryReadyAt = block.timestamp + recoveryDelay;
        emit RecoveryRequested(newKeyHash, recoveryReadyAt);
    }

    function executeRecovery() external onlyOwner {
        if (recoveryReadyAt == 0) revert NoRecovery();
        if (block.timestamp < recoveryReadyAt) revert RecoveryNotReady(recoveryReadyAt);
        ++nonce; // signatures of the lost key must not outlive it
        _replaceKey(pendingKeyHash);
    }

    /// @notice Stops a recovery with the current key. Anyone may send it, so a stolen or blocked wallet does not matter.
    function cancelRecovery(bytes calldata publicKey, bytes calldata signature) external {
        if (recoveryReadyAt == 0) revert NoRecovery();
        _authorize(keccak256(abi.encode(CANCEL_TYPEHASH, pendingKeyHash)), type(uint256).max, publicKey, signature);
    }

    // ------------------------------------------------------------------ messages

    /// @notice The 32 bytes a key signs. Tied to this chain, contract, owner, key and nonce.
    function digestOf(bytes32 signingKeyHash, bytes32 action) public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN, block.chainid, address(this), owner, signingKeyHash, nonce, action));
    }

    /// @notice Signed by a new key to prove that it works.
    function acceptDigest(bytes32 newKeyHash) public view returns (bytes32) {
        return digestOf(newKeyHash, keccak256(abi.encode(ACCEPT_TYPEHASH)));
    }

    // ------------------------------------------------------------------ internal

    /// @dev The signature proves that the key works before anything depends on it.
    function _registerKey(uint256 delay, bytes calldata publicKey, bytes calldata signature) internal {
        if (keyHash != bytes32(0)) revert AlreadyRegistered();
        if (delay != 0 && (delay < MIN_RECOVERY_DELAY || delay > MAX_RECOVERY_DELAY)) revert InvalidRecoveryDelay();
        bytes32 newKeyHash = keccak256(publicKey);
        _verify(digestOf(newKeyHash, keccak256(abi.encode(REGISTER_TYPEHASH, delay))), publicKey, signature);
        keyHash = newKeyHash;
        recoveryDelay = delay;
        ++nonce;
        emit KeyRegistered(owner, newKeyHash, delay);
    }

    /// @dev Accepts one signature of the current key. That the key signed proves it is not lost, so a pending recovery
    ///      ends here.
    function _authorize(bytes32 action, uint256 deadline, bytes calldata publicKey, bytes calldata signature) internal {
        if (keyHash == bytes32(0)) revert NotRegistered();
        if (block.timestamp > deadline) revert Expired();
        if (keccak256(publicKey) != keyHash) revert WrongKey();
        _verify(digestOf(keyHash, action), publicKey, signature);
        ++nonce;
        if (recoveryReadyAt != 0) {
            emit RecoveryCancelled(pendingKeyHash);
            (pendingKeyHash, recoveryReadyAt) = (bytes32(0), 0);
        }
    }

    function _replaceKey(bytes32 newKeyHash) private {
        emit KeyReplaced(keyHash, newKeyHash);
        keyHash = newKeyHash;
        (pendingKeyHash, recoveryReadyAt) = (bytes32(0), 0);
    }

    /// @dev The precompile gets one packed string, so both lengths must be exact. Fails closed: a chain without the
    ///      precompile returns nothing.
    function _verify(bytes32 digest, bytes calldata publicKey, bytes calldata signature) private view {
        if (publicKey.length != PUBLIC_KEY_LENGTH || signature.length != SIGNATURE_LENGTH) revert InvalidSignature();
        (bool ok, bytes memory result) = ML_DSA_65.staticcall(abi.encodePacked(publicKey, signature, digest));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert InvalidSignature();
    }
}
