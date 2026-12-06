import datetime as dt
import importlib.util
import io
import json
from pathlib import Path
import sys
import unittest
import urllib.error

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.agents/skills/finance-quick-log/scripts'))
spec = importlib.util.spec_from_file_location('dot_expense', ROOT / '.agents/skills/finance-quick-log/scripts/dot_expense.py')
client = importlib.util.module_from_spec(spec)
spec.loader.exec_module(client)
NOW = dt.datetime(2026, 10, 10, 16, 30, tzinfo=dt.timezone.utc)
INPUT = {'description': 'chosun', 'amount': '1100', 'date': 'today'}
ID = '10000000-0000-4000-8000-000000000001'
TX = '10000000-0000-4000-8000-000000000002'
KEY = 'ft_key_' + 'a' * 64


class Opener:
    def __init__(self, failure=None, status='recorded', mismatch=False):
        self.requests = []
        self.failure, self.status, self.mismatch = failure, status, mismatch

    def open(self, request, timeout):
        self.requests.append(request)
        if self.failure == 'timeout':
            raise TimeoutError()
        if self.failure == 'redirect':
            raise urllib.error.HTTPError(request.full_url, 302, 'redirect', {}, io.BytesIO(b'private upstream data'))
        body = json.loads(request.data)
        if request.full_url.endswith('/preview'):
            result = {'request_id': ID, 'date': '2026-10-11', 'digest': 'a' * 64,
                      'persisted': False, 'entry': {'amount': '1101.00' if self.mismatch else '1100.00'},
                      'summary': {'account': 'Cash', 'category': None, 'tags': []}}
            result['retry'] = {k: result[k] for k in ('request_id', 'date', 'digest')}
            result['retry']['text'] = body['text']
        else:
            result = {'id': ID, 'status': self.status, 'duplicate': len(self.requests) > 2,
                      'persisted': self.status == 'recorded', 'transaction_id': TX if self.status == 'recorded' else None}
        return io.BytesIO(json.dumps(result).encode())


class Tests(unittest.TestCase):
    def test_manila_day_and_cash_default(self):
        self.assertEqual(client.prepare(INPUT, NOW), {'text': 'chosun 1100 2026-10-11 Cash'})
        self.assertEqual(client.prepare({**INPUT, 'date': 'yesterday', 'account': 'RCBC Flex Visa'}, NOW),
                         {'text': 'chosun 1100 2026-10-10 RCBC Flex Visa'})

    def test_decimal_and_explicit_selectors(self):
        result = client.prepare({**INPUT, 'amount': '1100.50', 'selectors': 'category:"Food & Dining" #Dining'}, NOW)
        self.assertEqual(result['text'], 'chosun 1100.50 category:"Food & Dining" #Dining 2026-10-11 Cash')

    def test_invalid_financial_inputs_do_not_request(self):
        for bad in ({'amount': '0'}, {'amount': '-1'}, {'amount': '1.001'}, {'amount': 1100},
                    {'amount': '1,100'}, {'date': '10/9'}, {'date': '2026-02-30'},
                    {'date': '2026-10-12'}, {'account': ''}, {'owner_id': ID}):
            opener = Opener()
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                client.run('preview', {**INPUT, **bad}, opener, NOW)
            self.assertEqual(opener.requests, [])

    def test_bearer_flow_and_identical_retry(self):
        opener = Opener()
        preview = client.run('preview', INPUT, opener, NOW, key=KEY)
        receipt = client.run('commit', preview['retry'], opener, key=KEY)
        repeated = client.run('commit', preview['retry'], opener, key=KEY)
        self.assertTrue(receipt['persisted'])
        self.assertEqual(receipt['transaction_id'], repeated['transaction_id'])
        self.assertTrue(repeated['duplicate'])
        self.assertEqual(opener.requests[1].data, opener.requests[2].data)
        for request in opener.requests:
            self.assertEqual(dict(request.header_items()), {'Content-type': 'application/json', 'Authorization': 'Bearer ' + KEY})
            self.assertTrue(request.full_url.startswith(client.ORIGIN + '/api/v1/chatgpt/'))

    def test_key_comes_from_finance_api_key_then_file(self):
        import os, tempfile
        from unittest import mock
        with tempfile.TemporaryDirectory() as folder:
            path = client.Path(folder) / 'api-key'
            with mock.patch.object(client, 'KEY_FILE', path), mock.patch.dict(os.environ, {'FINANCE_API_KEY': ' ' + KEY + '\n'}):
                self.assertEqual(client.caller_key(), KEY)
            path.write_text(KEY + '\n')
            env = {k: v for k, v in os.environ.items() if k != 'FINANCE_API_KEY'}
            with mock.patch.object(client, 'KEY_FILE', path), mock.patch.dict(os.environ, env, clear=True):
                self.assertEqual(client.caller_key(), KEY)
            path.unlink()
            with mock.patch.object(client, 'KEY_FILE', path), mock.patch.dict(os.environ, env, clear=True):
                self.assertEqual(client.caller_key(), '')
        self.assertEqual(client.KEY_FILE.name, 'api-key')
        self.assertNotIn('FINANCE_DOT_' + 'CALLER', open(client.__file__).read())

    def test_missing_key_sends_no_authorization(self):
        opener = Opener()
        client.run('preview', INPUT, opener, NOW, key='')
        self.assertNotIn('Authorization', dict(opener.requests[0].header_items()))

    def test_pending_is_not_saved(self):
        opener = Opener(status='needs_review')
        retry = client.run('preview', INPUT, opener, NOW)['retry']
        result = client.run('commit', retry, opener)
        self.assertFalse(result['persisted'])
        self.assertIsNone(result['transaction_id'])

    def test_changed_amount_or_retry_cannot_commit(self):
        with self.assertRaises(ValueError):
            client.run('preview', INPUT, Opener(mismatch=True), NOW)
        opener = Opener()
        retry = client.run('preview', INPUT, opener, NOW)['retry']
        with self.assertRaises(ValueError):
            client.run('commit', {**retry, 'action': 'commit'}, opener)
        self.assertEqual(len(opener.requests), 1)

    def test_network_failures_do_not_claim_saved_or_auto_retry(self):
        retry = client.run('preview', INPUT, Opener(), NOW)['retry']
        for failure in ('timeout', 'redirect'):
            opener = Opener(failure=failure)
            with self.assertRaises(ValueError):
                client.run('commit', retry, opener)
            self.assertEqual(len(opener.requests), 1)


if __name__ == '__main__':
    unittest.main()
