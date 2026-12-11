// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Anchors SHA-256 fingerprints, never documents or counterparties.
contract DocumentRegistry {
    struct Registration { bytes32 fileHash; address registrar; uint64 registeredAt; }
    address public immutable owner;
    mapping(bytes32 => Registration) private registrations;

    event DocumentRegistered(bytes32 indexed documentId, bytes32 fileHash, address indexed registrar, uint64 registeredAt);

    constructor(address registrar) {
        require(registrar != address(0), "Zero registrar");
        owner = registrar;
    }

    function registerDocument(bytes32 documentId, bytes32 fileHash) external {
        require(msg.sender == owner, "Only registrar");
        require(documentId != bytes32(0) && fileHash != bytes32(0), "Empty fingerprint");
        require(registrations[documentId].registeredAt == 0, "Already registered");
        uint64 timestamp = uint64(block.timestamp);
        registrations[documentId] = Registration(fileHash, msg.sender, timestamp);
        emit DocumentRegistered(documentId, fileHash, msg.sender, timestamp);
    }

    function getRegistration(bytes32 documentId) external view returns (Registration memory) {
        return registrations[documentId];
    }
}
