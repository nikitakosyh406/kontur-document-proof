"""Opt-in integration check against running Next.js + FastAPI."""
import os

import httpx
import pytest

pytestmark = pytest.mark.skipif(os.environ.get('KONTUR_LIVE_TEST') != '1', reason='Requires local servers')


def test_gateway_origin_and_private_key():
    base = 'http://127.0.0.1:3100'
    with httpx.Client(base_url=base, timeout=10) as client:
        assert client.get('/api/registry/documents').status_code == 200
        body = {'document_id': 'MISSING-LIVE-TEST', 'hash': '0' * 64}
        valid = client.post('/api/registry/verify', json=body, headers={'Origin': base})
        assert valid.status_code == 200, valid.text
        assert valid.json()['result'] == 'missing'
        assert client.post('/api/registry/verify', json=body, headers={'Origin': 'http://other-site.invalid'}).status_code == 403
        assert client.get('/api/registry/documents', headers={'Host': 'other-site.invalid'}).status_code == 403
        assert client.get('/api/registry/api-key.txt').status_code == 404
