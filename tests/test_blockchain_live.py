"""Uses only a loopback Hardhat chain and temporary databases."""
import json
import os
import shutil

import pytest
from fastapi.testclient import TestClient
from web3 import Web3

from backend.blockchain import Blockchain, document_key
from backend.main import ROOT, create_app, demo_pdf

pytestmark = pytest.mark.skipif(os.environ.get('KONTUR_CHAIN_TEST') != '1', reason='Requires local deployed Hardhat')


@pytest.fixture
def setup(tmp_path):
    shutil.copyfile(ROOT / 'data/deployment.json', tmp_path / 'deployment.json')
    connection = Blockchain(tmp_path).connect()
    web3, _, config = connection
    assert web3.eth.chain_id == 31337 and config['rpcUrl'] == 'http://127.0.0.1:8545'
    snapshot = web3.provider.make_request('evm_snapshot', [])['result']
    with TestClient(create_app(tmp_path, 'test'), headers={'X-API-Key': 'test'}) as client:
        document = client.post('/documents', files={'file': ('test.pdf', demo_pdf(), 'application/pdf')}, data={'company': 'Test'}).json()
        yield client, document, connection, tmp_path
    web3.provider.make_request('evm_setAutomine', [True])
    web3.provider.make_request('evm_revert', [snapshot])


def send(connection, document, file_hash=None, document_id=None):
    _, contract, config = connection
    return contract.functions.registerDocument(document_key(document_id or document['id']), bytes.fromhex(file_hash or document['hash'])).transact({'from': config['registrar'], 'gas': 200000})


def test_full_registration_is_verified_and_idempotent(setup):
    client, document, connection, _ = setup
    web3, _, _ = connection
    tx = send(connection, document)
    response = client.post(f"/documents/{document['id']}/registration", json={'tx_hash': Web3.to_hex(tx)})
    assert response.status_code == 200, response.text
    assert response.json()['status'] == 'registered'
    assert response.json()['anchor']['block_number'] == web3.eth.get_transaction_receipt(tx)['blockNumber']
    assert client.get('/documents').json()[0]['status'] == 'registered'
    assert client.post(f"/documents/{document['id']}/registration", json={}).status_code == 200
    assert len(client.get('/events').json()) == 2
    matched = client.post('/verify', json={'document_id': document['id'], 'hash': document['hash']}).json()
    assert matched['anchored'] and matched['basis'] == 'blockchain' and matched['result'] == 'match'
    altered = client.post('/verify', json={'document_id': document['id'], 'hash': '0' * 64}).json()
    assert altered['result'] == 'mismatch' and altered['anchored']


def test_wrong_hash_and_document_do_not_gain_registered_status(setup):
    client, document, connection, _ = setup
    for tx in [send(connection, document, file_hash='1' * 64), send(connection, document, document_id='FOREIGN-ID')]:
        response = client.post(f"/documents/{document['id']}/registration", json={'tx_hash': Web3.to_hex(tx)})
        assert response.status_code == 422, response.text
    assert client.get('/documents').json()[0]['status'] == 'prepared'
    assert len(client.get('/events').json()) == 1


def test_wallet_transfer_is_not_a_document_registration(setup):
    client, document, connection, _ = setup
    web3, _, config = connection
    tx = web3.eth.send_transaction({'from': config['registrar'], 'to': web3.eth.accounts[1], 'value': 1})
    assert client.post(f"/documents/{document['id']}/registration", json={'tx_hash': Web3.to_hex(tx)}).status_code == 422


def test_pending_transaction_and_recovery(setup):
    client, document, connection, _ = setup
    web3, _, _ = connection
    web3.provider.make_request('evm_setAutomine', [False])
    tx = send(connection, document)
    response = client.post(f"/documents/{document['id']}/registration", json={'tx_hash': Web3.to_hex(tx)})
    assert response.status_code == 200, response.text
    assert response.json()['status'] == 'pending'
    web3.provider.make_request('evm_mine', [])
    web3.provider.make_request('evm_setAutomine', [True])
    refreshed = client.get('/documents').json()[0]
    assert refreshed['status'] == 'registered' and refreshed['anchor']['block_number'] is not None
    assert client.post(f"/documents/{document['id']}/registration", json={'tx_hash': Web3.to_hex(tx)}).json()['status'] == 'registered'


def test_chain_rollback_invalidates_old_confirmation(setup):
    client, document, connection, _ = setup
    web3, _, _ = connection
    snapshot = web3.provider.make_request('evm_snapshot', [])['result']
    tx = send(connection, document)
    assert client.post(f"/documents/{document['id']}/registration", json={'tx_hash': Web3.to_hex(tx)}).json()['status'] == 'registered'
    web3.provider.make_request('evm_revert', [snapshot])
    assert client.get('/documents').json()[0]['status'] == 'stale'
    assert client.post('/verify', json={'document_id': document['id'], 'hash': document['hash']}).json()['anchored'] is False


def test_wrong_network_and_runtime_are_rejected(setup):
    client, _, _, directory = setup
    path = directory / 'deployment.json'
    original = json.loads(path.read_text())
    for replacement in [{'chainId': 1}, {'runtimeCodeHash': '0x' + '0' * 64}]:
        path.write_text(json.dumps({**original, **replacement}))
        assert client.get('/blockchain/config').json()['ready'] is False


def test_recover_after_browser_loses_transaction_hash(setup):
    client, document, connection, _ = setup
    send(connection, document)
    response = client.post(f"/documents/{document['id']}/registration", json={})
    assert response.status_code == 200, response.text
    assert response.json()['status'] == 'registered'
