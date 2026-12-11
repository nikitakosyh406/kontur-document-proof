const assert = require('node:assert/strict');
const { ethers } = require('hardhat');

describe('DocumentRegistry', function () {
  let contract, owner, other;
  const id = ethers.sha256(ethers.toUtf8Bytes('DOC-TEST'));
  const hash = ethers.sha256(ethers.toUtf8Bytes('PDF bytes'));
  beforeEach(async () => { [owner, other] = await ethers.getSigners(); contract = await ethers.deployContract('DocumentRegistry', [owner.address]); });
  it('stores the fingerprint and authorized registrar', async () => {
    await (await contract.registerDocument(id, hash)).wait();
    const record = await contract.getRegistration(id);
    assert.equal(record.fileHash, hash); assert.equal(record.registrar, owner.address); assert.ok(record.registeredAt > 0n);
  });
  it('emits DocumentRegistered with document ID, hash, sender and timestamp', async () => {
    const receipt = await (await contract.registerDocument(id, hash)).wait();
    const event = receipt.logs.map(log => contract.interface.parseLog(log)).find(log => log?.name === 'DocumentRegistered');
    assert.equal(event.args.documentId, id); assert.equal(event.args.fileHash, hash); assert.equal(event.args.registrar, owner.address);
    assert.equal(event.args.registeredAt, BigInt((await ethers.provider.getBlock(receipt.blockNumber)).timestamp));
  });
  it('rejects unauthorized writes', async () => { await assert.rejects(contract.connect(other).registerDocument(id, hash), /Only registrar/); });
  it('does not allow replacing an existing fingerprint', async () => { await contract.registerDocument(id, hash); await assert.rejects(contract.registerDocument(id, ethers.id('changed')), /Already registered/); });
  it('rejects empty ID or hash', async () => { await assert.rejects(contract.registerDocument(ethers.ZeroHash, hash), /Empty fingerprint/); await assert.rejects(contract.registerDocument(id, ethers.ZeroHash), /Empty fingerprint/); });
  it('returns an empty registration for an unknown document', async () => { assert.equal((await contract.getRegistration(id)).registeredAt, 0n); });
  it('rejects a zero registrar', async () => { await assert.rejects(ethers.deployContract('DocumentRegistry', [ethers.ZeroAddress]), /Zero registrar/); });
});
