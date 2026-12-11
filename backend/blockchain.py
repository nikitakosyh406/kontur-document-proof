"""Read and validate the configured deployment. No signing keys are used here."""
import hashlib
import json
from pathlib import Path

from web3 import Web3
from web3.exceptions import TransactionNotFound


class ChainError(Exception):
    def __init__(self, message, status=503):
        super().__init__(message)
        self.status = status


def document_key(document_id: str) -> bytes:
    return hashlib.sha256(document_id.encode('utf-8')).digest()


class Blockchain:
    def __init__(self, data_dir: Path):
        self.path = data_dir / 'deployment.json'

    def connect(self):
        try:
            if not self.path.exists():
                raise ChainError('Контракт ещё не развёрнут')
            config = json.loads(self.path.read_text(encoding='utf-8'))
            web3 = Web3(Web3.HTTPProvider(config['rpcUrl'], request_kwargs={'timeout': 3}))
            if web3.eth.chain_id != config['chainId']:
                raise ChainError('RPC подключён к другой сети', 409)
            if Web3.to_hex(web3.eth.get_block(0)['hash']).lower() != config['genesisHash'].lower():
                raise ChainError('Блокчейн-сеть была пересоздана. Разверните контракт повторно.', 409)
            deployment = web3.eth.get_transaction_receipt(config['deploymentTx'])
            if deployment['status'] != 1 or Web3.to_hex(deployment['blockHash']).lower() != config['deploymentBlockHash'].lower() or deployment['contractAddress'].lower() != config['address'].lower():
                raise ChainError('Развёртывание контракта не подтверждено в текущей сети', 409)
            if Web3.to_hex(web3.keccak(web3.eth.get_code(config['address']))).lower() != config['runtimeCodeHash'].lower():
                raise ChainError('Код контракта отличается от ожидаемого', 409)
            contract = web3.eth.contract(address=Web3.to_checksum_address(config['address']), abi=config['abi'])
            if contract.functions.owner().call().lower() != config['registrar'].lower():
                raise ChainError('Адрес регистратора не совпадает с контрактом', 409)
            return web3, contract, config
        except ChainError:
            raise
        except Exception as error:
            raise ChainError('Локальная блокчейн-сеть недоступна или её состояние изменилось') from error

    def configuration(self):
        try:
            _, _, config = self.connect()
            return {'ready': True, 'chainId': config['chainId'], 'address': config['address'], 'registrar': config['registrar'], 'rpcUrl': config['rpcUrl'], 'abi': config['abi'], 'deploymentId': config['deploymentBlockHash'], 'local': config['chainId'] == 31337, 'message': 'Локальная сеть Hardhat подключена'}
        except ChainError as error:
            return {'ready': False, 'message': str(error), 'local': True}

    @staticmethod
    def read(connection, document_id):
        _, contract, _ = connection
        value = contract.functions.getRegistration(document_key(document_id)).call()
        if not value[2]:
            return None
        return {'hash': bytes(value[0]).hex(), 'registrar': value[1], 'registered_at': int(value[2])}

    def inspect(self, connection, document_id, expected_hash, tx_hash=None):
        web3, contract, config = connection
        key = document_key(document_id)
        if not tx_hash:
            logs = contract.events.DocumentRegistered().get_logs(from_block=config['deploymentBlock'], to_block='latest', argument_filters={'documentId': key})
            if not logs:
                raise ChainError('Запись документа в контракте не найдена', 404)
            tx_hash = Web3.to_hex(logs[-1]['transactionHash'])
        try:
            tx = web3.eth.get_transaction(tx_hash)
        except TransactionNotFound:
            raise ChainError('Транзакция не найдена в заданной сети', 404)
        expected_input = contract.encode_abi('registerDocument', args=[key, bytes.fromhex(expected_hash)])
        if not tx.get('to') or tx['to'].lower() != config['address'].lower() or tx['from'].lower() != config['registrar'].lower() or Web3.to_hex(tx['input']).lower() != expected_input.lower() or tx['value'] != 0:
            raise ChainError('Транзакция не соответствует документу, хешу или регистратору', 422)
        base = {'tx_hash': Web3.to_hex(tx['hash']), 'deployment_id': config['deploymentBlockHash'], 'chain_id': config['chainId'], 'contract_address': config['address'], 'registrar': tx['from']}
        try:
            receipt = web3.eth.get_transaction_receipt(tx_hash)
        except TransactionNotFound:
            return {**base, 'state': 'pending', 'block_number': None, 'block_hash': None, 'registered_at': None}
        if receipt['status'] != 1:
            raise ChainError('Транзакция завершилась ошибкой', 422)
        if web3.eth.get_block(receipt['blockNumber'])['hash'] != receipt['blockHash']:
            raise ChainError('Блок транзакции больше не входит в текущую цепочку', 409)
        events = contract.events.DocumentRegistered().process_receipt(receipt)
        matching = [event for event in events if event['address'].lower() == config['address'].lower() and bytes(event['args']['documentId']) == key and bytes(event['args']['fileHash']).hex() == expected_hash and event['args']['registrar'].lower() == config['registrar'].lower()]
        record = self.read(connection, document_id)
        if len(matching) != 1 or not record or record['hash'] != expected_hash or record['registrar'].lower() != config['registrar'].lower() or record['registered_at'] != matching[0]['args']['registeredAt']:
            raise ChainError('Событие или состояние контракта не подтверждает регистрацию', 409)
        return {**base, 'state': 'registered', 'block_number': receipt['blockNumber'], 'block_hash': Web3.to_hex(receipt['blockHash']), 'registered_at': record['registered_at']}
