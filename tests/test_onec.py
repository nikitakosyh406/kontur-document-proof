import base64
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app, demo_pdf


@pytest.fixture
def exchange(tmp_path):
    app = create_app(tmp_path, 'web-key')
    key = (tmp_path / 'onec-api-key.txt').read_text()
    instance = str(uuid4())
    headers = {'X-API-Key': key, 'X-OneC-Instance': instance}
    body = {'source_id': str(uuid4()), 'version': 1, 'company': 'ООО «1С»', 'number': '000001', 'amount': '12500.50', 'document_date': '2026-12-11', 'filename': 'Акт.pdf', 'pdf_base64': base64.b64encode(demo_pdf()).decode()}
    with TestClient(app) as client:
        yield client, headers, body


def test_import_retry_and_status(exchange):
    client, headers, body = exchange
    first = client.post('/onec/documents', json=body, headers=headers)
    assert first.status_code == 200, first.text
    doc = first.json()
    assert doc['source'] == 'onec' and doc['status'] == 'prepared' and doc['amount'] == 12500.5
    assert client.post('/onec/documents', json=body, headers=headers).json()['id'] == doc['id']
    assert client.get('/onec/documents/' + doc['id'], headers=headers).json()['hash'] == doc['hash']
    web_headers = {'X-API-Key': 'web-key'}
    assert len(client.get('/documents', headers=web_headers).json()) == 1
    assert len(client.get('/events', headers=web_headers).json()) == 1
    state = client.get('/integration/onec', headers=web_headers).json()
    assert state['configured'] and state['documents'] == 1


def test_keys_are_scoped(exchange):
    client, headers, body = exchange
    assert client.post('/onec/documents', json=body, headers={'X-API-Key': 'web-key', 'X-OneC-Instance': headers['X-OneC-Instance']}).status_code == 401
    assert client.get('/documents', headers=headers).status_code == 401
    assert client.post('/onec/documents', json=body).status_code == 401
    assert client.post('/onec/ping', headers={'X-API-Key': headers['X-API-Key']}).status_code == 422


@pytest.mark.parametrize('change', [{'amount': '1.00'}, {'company': 'Изменённый контрагент'}, {'pdf_base64': base64.b64encode(demo_pdf() + b'changed').decode()}])
def test_same_version_cannot_change(exchange, change):
    client, headers, body = exchange
    assert client.post('/onec/documents', json=body, headers=headers).status_code == 200
    assert client.post('/onec/documents', json={**body, **change}, headers=headers).status_code == 409


def test_new_version_is_a_new_record(exchange):
    client, headers, body = exchange
    first = client.post('/onec/documents', json=body, headers=headers).json()
    second = client.post('/onec/documents', json={**body, 'version': 2, 'amount': '1.00'}, headers=headers).json()
    assert first['id'] != second['id']


def test_instance_isolation(exchange):
    client, headers, body = exchange
    doc = client.post('/onec/documents', json=body, headers=headers).json()
    other = {**headers, 'X-OneC-Instance': str(uuid4())}
    assert client.get('/onec/documents/' + doc['id'], headers=other).status_code == 404
    assert client.post('/onec/documents', json=body, headers=other).json()['id'] != doc['id']


def test_parallel_retry_does_not_duplicate(exchange):
    client, headers, body = exchange
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: client.post('/onec/documents', json=body, headers=headers), range(4)))
    assert all(r.status_code == 200 for r in results), [r.text for r in results]
    assert len({r.json()['id'] for r in results}) == 1
    assert len(client.get('/events', headers={'X-API-Key': 'web-key'}).json()) == 1


@pytest.mark.parametrize('data', ['not base64!', base64.b64encode(b'not a PDF').decode()])
def test_invalid_pdf(exchange, data):
    client, headers, body = exchange
    assert client.post('/onec/documents', json={**body, 'pdf_base64': data}, headers=headers).status_code in (415, 422)
