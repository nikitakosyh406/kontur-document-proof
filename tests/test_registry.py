import hashlib
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.main import Document, LIMIT, create_app, demo_pdf

KEY = 'test-secret'
HEADERS = {'X-API-Key': KEY}


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(tmp_path, KEY)) as test_client:
        test_client.headers.update(HEADERS)
        yield test_client


def upload(client, content=None, **data):
    return client.post('/documents', files={'file': ('акт.pdf', demo_pdf() if content is None else content, 'application/pdf')}, data={'company': 'ООО «Проверка»', 'number': 'АКТ-001', 'amount': '1234,56', **data})


def test_upload_download_verify_and_persistence(tmp_path):
    app = create_app(tmp_path, KEY)
    with TestClient(app, headers=HEADERS) as client:
        response = upload(client)
        assert response.status_code == 201, response.text
        doc = response.json()
        assert doc['amount'] == 1234.56
        assert doc['status'] == 'prepared' and not doc['is_demo']
        assert doc['hash'] == hashlib.sha256(demo_pdf()).hexdigest()
        assert client.get(f"/documents/{doc['id']}/file").content == demo_pdf()
        assert len(client.get('/events').json()) == 1
        for value, expected in [(doc['hash'], 'match'), ('0' * 64, 'mismatch')]:
            result = client.post('/verify', json={'document_id': doc['id'], 'hash': value}).json()
            assert result['result'] == expected
            assert result['anchored'] is False
        assert client.post('/verify', json={'document_id': 'unknown', 'hash': doc['hash']}).json()['result'] == 'missing'
    # A new application/engine reads the same bytes and events from disk.
    with TestClient(create_app(tmp_path, KEY), headers=HEADERS) as restarted:
        assert restarted.get('/documents').json()[0]['id'] == doc['id']
        assert restarted.get(f"/documents/{doc['id']}/file").content == demo_pdf()
        assert len(restarted.get('/events').json()) == 1


@pytest.mark.parametrize('method,path', [('get', '/documents'), ('get', '/events'), ('get', '/documents/missing'), ('get', '/documents/missing/file'), ('post', '/examples'), ('post', '/verify')])
def test_private_endpoints_require_key(tmp_path, method, path):
    with TestClient(create_app(tmp_path, KEY)) as client:
        response = getattr(client, method)(path)
        assert response.status_code == 401
        assert getattr(client, method)(path, headers={'X-API-Key': 'wrong'}).status_code == 401


@pytest.mark.parametrize('amount', ['-1', 'NaN', 'Infinity', '1.001', '10000000000', 'abc'])
def test_invalid_amount_is_not_saved(client, amount):
    assert upload(client, amount=amount).status_code == 422
    assert client.get('/documents').json() == []
    assert client.get('/events').json() == []


@pytest.mark.parametrize('content', [b'not a PDF', b'%PDF-1.4\ntruncated'])
def test_invalid_pdf_rejected(client, content):
    assert upload(client, content=content).status_code == 415
    assert client.get('/documents').json() == []


def test_size_limit(client):
    assert upload(client, content=b'%PDF-' + b'x' * LIMIT).status_code == 413
    assert client.get('/documents').json() == []


def test_invalid_metadata_and_hash(client):
    assert upload(client, company='   ').status_code == 422
    assert upload(client, document_date='2026-02-31').status_code == 422
    assert client.post('/verify', json={'document_id': 'x', 'hash': 'invalid'}).status_code == 422


def test_examples_are_explicit_and_idempotent(client):
    assert client.get('/documents').json() == []
    first = client.post('/examples').json()
    second = client.post('/examples').json()
    assert first == second and first['is_demo']
    assert first['status'] == 'prepared'
    assert len(client.get('/events').json()) == 1


def test_file_tampering_is_detected(client):
    from sqlalchemy.orm import Session
    doc = upload(client).json()
    with Session(client.app.state.engine) as db:
        stored = db.scalar(select(Document).where(Document.id == doc['id']))
        stored.content += b'changed'
        db.commit()
    assert client.get(f"/documents/{doc['id']}/file").status_code == 409


def test_concurrent_uploads_have_distinct_ids(client):
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: upload(client), range(6)))
    assert all(r.status_code == 201 for r in responses)
    assert len({r.json()['id'] for r in responses}) == 6
    assert len(client.get('/events').json()) == 6


def test_generated_key_survives_restart(tmp_path):
    app = create_app(tmp_path)
    key = (tmp_path / 'api-key.txt').read_text()
    with TestClient(app, headers={'X-API-Key': key}) as client:
        assert upload(client).status_code == 201
    with TestClient(create_app(tmp_path), headers={'X-API-Key': key}) as client:
        assert len(client.get('/documents').json()) == 1
    assert (tmp_path / 'api-key.txt').read_text() == key
