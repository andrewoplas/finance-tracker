#!/usr/bin/env python3
"""Expense preview/commit with an app API key (ft_key_). Financial intent is interpreted by the skill."""
import datetime as dt
from decimal import Decimal
import json
import re
import sys
import uuid
from zoneinfo import ZoneInfo

from quick_log import NoRedirect
import os
from pathlib import Path
import ssl
import urllib.error
import urllib.request

ORIGIN = 'https://finance.andrewoplas.com'
KEY_FILE = Path.home() / '.config' / 'finance-tracker' / 'api-key'


def caller_key():
    """App API key: FINANCE_API_KEY, else the private key file. Empty when neither is set."""
    key = os.environ.get('FINANCE_API_KEY', '').strip()
    if not key and KEY_FILE.is_file():
        key = KEY_FILE.read_text().strip()
    return key


def prepare(payload, now=None):
    allowed = {'description', 'amount', 'date', 'account', 'selectors'}
    if not isinstance(payload, dict) or set(payload) - allowed or not {'description', 'amount'} <= set(payload):
        raise ValueError('Supply description and amount; optional date, account, selectors')
    description = payload['description']
    amount = payload['amount']
    account = payload.get('account', 'Cash')
    selectors = payload.get('selectors', '')
    for value in (description, account):
        if not isinstance(value, str) or not value.strip() or any(c in value for c in '\n\r\x00'):
            raise ValueError('Description and account must be nonempty single-line strings')
    if not isinstance(selectors, str) or any(c in selectors for c in '\n\r\x00'):
        raise ValueError('Selectors must be a single-line string')
    if not isinstance(amount, str) or not re.fullmatch(r'[0-9]+(?:\.[0-9]{1,2})?', amount) or Decimal(amount) <= 0:
        raise ValueError('Amount must be a positive PHP decimal string with at most two decimals, without commas')
    today = (now or dt.datetime.now(ZoneInfo('Asia/Manila'))).astimezone(ZoneInfo('Asia/Manila')).date()
    supplied = payload.get('date', 'today')
    if supplied in ('today', 'yesterday'):
        date = today - dt.timedelta(days=int(supplied == 'yesterday'))
    else:
        if not isinstance(supplied, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', supplied):
            raise ValueError('Date must be today, yesterday, or full YYYY-MM-DD')
        try:
            date = dt.date.fromisoformat(supplied)
        except ValueError:
            raise ValueError('Invalid calendar date') from None
    if date > today:
        raise ValueError('Future expense dates are not supported')
    text = ' '.join(v for v in (description.strip(), amount, selectors.strip(), date.isoformat(), account.strip()) if v)
    if len(text.encode()) > 1000:
        raise ValueError('Expense text exceeds 1000 bytes')
    return {'text': text}


def validate_retry(value):
    if not isinstance(value, dict) or set(value) != {'request_id', 'text', 'date', 'digest'}:
        raise ValueError('Use the unchanged preview retry object')
    try:
        uuid.UUID(value['request_id'])
        dt.date.fromisoformat(value['date'])
    except (ValueError, TypeError, AttributeError):
        raise ValueError('Invalid retry UUID or date') from None
    if not isinstance(value['text'], str) or not value['text'].strip() or len(value['text'].encode()) > 1000 or not re.fullmatch(r'[a-f0-9]{64}', str(value['digest'])):
        raise ValueError('Invalid retry text or digest')


def call(mode, payload, opener=None, key=None):
    headers = {'Content-Type': 'application/json'}
    key = caller_key() if key is None else key
    if key:
        headers['Authorization'] = 'Bearer ' + key
    request = urllib.request.Request(ORIGIN + '/api/v1/chatgpt/' + mode,
        data=json.dumps(payload).encode(), method='POST', headers=headers)
    cafile = os.environ.get('SSL_CERT_FILE')
    if not cafile and sys.platform == 'darwin' and Path('/etc/ssl/cert.pem').is_file():
        cafile = '/etc/ssl/cert.pem'
    client = opener or urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=cafile)))
    try:
        with client.open(request, timeout=30) as response:
            raw = response.read(65537)
            if len(raw) > 65536:
                raise ValueError('Oversized response; outcome unconfirmed')
            return json.loads(raw)
    except urllib.error.HTTPError as error:
        code = ''
        try:
            value = json.loads(error.read(4096))
            candidate = value.get('error', '')
            if isinstance(candidate, str) and re.fullmatch(r'[a-z_]{1,80}', candidate):
                code = ': ' + candidate
        except (ValueError, AttributeError):
            pass
        hint = f'. Set FINANCE_API_KEY or {KEY_FILE} to a write API key from Settings' if error.code == 401 else ''
        raise ValueError(f'HTTP {error.code}{code}; no confirmed save. Preserve the commit retry object{hint}') from None
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        raise ValueError('Connection/response failed; outcome unconfirmed. Retry the identical commit object once') from None


def run(mode, payload, opener=None, now=None, key=None):
    if mode == 'prepare':
        return prepare(payload, now)
    if mode == 'preview':
        body = prepare(payload, now)
        result = call(mode, body, opener, key)
        if not isinstance(result, dict):
            raise ValueError('Invalid preview; do not commit')
        retry = result.get('retry')
        validate_retry(retry)
        if result.get('persisted') is not False or not isinstance(result.get('entry'), dict) or not isinstance(result.get('summary'), dict) or retry['text'] != body['text'] or any(retry[k] != result.get(k) for k in ('request_id', 'date', 'digest')):
            raise ValueError('Invalid preview; do not commit')
        if Decimal(str(result['entry'].get('amount'))) != Decimal(payload['amount']):
            raise ValueError('Preview amount differs; do not commit')
        # Preserve the server retry object, including its exact text and UUID.
        return result
    if mode != 'commit':
        raise ValueError('Use status, prepare, preview, or commit')
    validate_retry(payload)
    result = call(mode, payload, opener, key)
    try:
        uuid.UUID(result['id'])
        if not isinstance(result['duplicate'], bool):
            raise ValueError()
        if result['status'] == 'recorded':
            uuid.UUID(result['transaction_id'])
            if result['persisted'] is not True:
                raise ValueError()
        elif result['status'] != 'needs_review' or result['persisted'] is not False or result.get('transaction_id'):
            raise ValueError()
    except (KeyError, ValueError, TypeError, AttributeError):
        raise ValueError('Invalid receipt; outcome unconfirmed. Preserve the commit retry object') from None
    return result


def main():
    mode = sys.argv[1] if len(sys.argv) == 2 else ''
    try:
        if mode == 'status':
            print(json.dumps({'origin': ORIGIN, 'bearer_required': True, 'api_key_configured': bool(caller_key()), 'live_verified': False}))
            return 0
        raw = sys.stdin.buffer.read(4097)
        if len(raw) > 4096:
            raise ValueError('Input exceeds 4096 bytes')
        print(json.dumps(run(mode, json.loads(raw))))
        return 0
    except Exception as error:
        message = str(error) if isinstance(error, ValueError) and not isinstance(error, json.JSONDecodeError) else 'Invalid input or response; outcome unconfirmed'
        print(json.dumps({'error': message, 'persisted': False if mode in ('prepare', 'preview') else None}))
        return 1


if __name__ == '__main__':
    sys.exit(main())
