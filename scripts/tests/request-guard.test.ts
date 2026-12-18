import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRequest, createRateLimiter, isAuthorized, limitsFor, type GuardedRequest } from '@/lib/request-guard';
import { validateBufferForIngestion } from '@/lib/cloud-ingestion';

const request = (over: Partial<Omit<GuardedRequest, 'headers'>> & { headers?: Record<string, string> } = {}): GuardedRequest => {
  const headers = new Headers({ host: 'localhost:3000', 'content-length': '10', ...over.headers });
  return { method: 'POST', pathname: '/api/v1/hybridsearch', ...over, headers };
};
const code = (r: GuardedRequest) => checkRequest(r)?.code ?? null;

test('blocks state changes sent by another site but allows the app and command line clients', () => {
  assert.equal(code(request({ headers: { 'sec-fetch-site': 'cross-site' } })), 'CROSS_SITE_REQUEST');
  assert.equal(code(request({ headers: { 'sec-fetch-site': 'same-site' } })), 'CROSS_SITE_REQUEST');
  assert.equal(code(request({ headers: { origin: 'https://evil.example' } })), 'CROSS_SITE_REQUEST');
  assert.equal(code(request({ headers: { origin: 'null' } })), 'CROSS_SITE_REQUEST');
  assert.equal(code(request({ headers: { origin: 'http://localhost:3000' } })), null);
  assert.equal(code(request({ headers: { 'sec-fetch-site': 'same-origin' } })), null);
  assert.equal(code(request()), null);
});

test('refuses document ids that could change the upstream path', () => {
  for (const id of ['..%2F..%2Fhealth', '%2e%2e', 'a%3Fx=1', 'a%23', 'x'.repeat(65)])
    assert.equal(code(request({ method: 'GET', pathname: `/api/v1/documents/${id}` })), 'INVALID_ID', id);
  for (const id of ['cuda_kernel', '24a1c972-f95c-43e8-874a-b4b878f43c08', 'summary'])
    assert.equal(code(request({ method: 'GET', pathname: `/api/v1/documents/${id}/chunks` })), null, id);
});

test('refuses bodies that are too large or of unknown size before reading them', () => {
  assert.equal(code(request({ headers: { 'content-length': '2000000' } })), 'PAYLOAD_TOO_LARGE');
  const upload = { pathname: '/api/v1/documents/upload-batch' };
  assert.equal(code(request({ ...upload, headers: { 'content-length': '200000000' } })), null);
  assert.equal(code(request({ ...upload, headers: { 'content-length': '300000000' } })), 'PAYLOAD_TOO_LARGE');
  assert.equal(code(request({ headers: { 'transfer-encoding': 'chunked', 'content-length': '' } })), 'LENGTH_REQUIRED');
});

test('limits each client per minute and starts again in the next minute', () => {
  const allow = createRateLimiter();
  for (let i = 0; i < 3; i++) assert.equal(allow('a', 3, 1000), true);
  assert.equal(allow('a', 3, 2000), false);
  assert.equal(allow('b', 3, 2000), true);
  assert.equal(allow('a', 3, 61_001), true);
});

test('signing in and registering share a low limit, signing out does not', () => {
  for (const route of ['login', 'register', 'login/'])
    assert.deepEqual(limitsFor('POST', `/api/v1/auth/${route}`), { group: 'auth', client: 20 });
  for (const route of ['logout', 'me']) assert.equal(limitsFor('POST', `/api/v1/auth/${route}`).group, 'other');
});

test('asks for the password only when one is set', () => {
  const basic = (value: string) => `Basic ${Buffer.from(value).toString('base64')}`;
  assert.equal(isAuthorized(null, undefined), true);
  assert.equal(isAuthorized(null, 'pa:ss'), false);
  assert.equal(isAuthorized(basic('any:wrong'), 'pa:ss'), false);
  assert.equal(isAuthorized(basic('any:pa:ss'), 'pa:ss'), true);
});

const pdf = (body: string) => Buffer.from(`%PDF-1.7\n${body}`, 'latin1');
const verdict = (body: string) => validateBufferForIngestion('a.pdf', pdf(body)).errorCode ?? 'ok';

test('finds active PDF content behind escapes, odd spacing and padding', () => {
  for (const body of ['<</S/J#61vaScript>>', '<</JS\n(app)>>', '<</JS[1]>>', '<</#4a#53 (x)>>', '<</S/L#61unch>>', `${' '.repeat(3_000_000)}<</S/JavaScript>>`])
    assert.equal(verdict(body), 'SECURITY_ACTIVE_CONTENT_BLOCKED', body.trim());
});

test('does not mistake longer names or compressed bytes for active content', () => {
  assert.equal(verdict('<</JSON 1 /LaunchPad 2>>'), 'ok');
  assert.equal(verdict('<</Length 9>>\nstream\nx/JS (y\x00z\nendstream'), 'ok');
});

test('refuses a file name too long for the disk', () => {
  assert.equal(validateBufferForIngestion(`${'a'.repeat(250)}.txt`, Buffer.from('hi')).errorCode, 'INVALID_NAME');
});
