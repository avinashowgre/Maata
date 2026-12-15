// Isolated test server; never inherit a developer's TLS or origin configuration.
delete process.env.MAATA_TLS_KEY;
delete process.env.MAATA_TLS_CERT;
delete process.env.MAATA_ORIGIN;
process.env.MAATA_ADMIN_TOKEN = 'synthetic-visual-test-admin';
// Each browser context sends its own address, so tests do not share one sign-up limit.
process.env.MAATA_TRUST_PROXY = '1';
const {server} = await import('../../server.mjs');
server.listen(4183,'127.0.0.1');
