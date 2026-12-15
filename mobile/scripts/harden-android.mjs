// Maata promises no cloud backup of chats. Android backs up app data by default, so turn it off.
// Safe to run repeatedly; runs after "cap add android".
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const main = new URL(process.argv[2] ? `file://${process.argv[2]}/` : '../android/app/src/main/', import.meta.url);
const file = new URL('AndroidManifest.xml', main);
let xml = await readFile(file, 'utf8');
const tag = xml.match(/<application\b[^>]*>/)?.[0];
if (!tag) throw Error('No <application> tag in AndroidManifest.xml');
const set = (t, name, value) => new RegExp(`android:${name}="[^"]*"`).test(t) ? t.replace(new RegExp(`android:${name}="[^"]*"`), `android:${name}="${value}"`) : t.replace('<application', `<application\n        android:${name}="${value}"`);
xml = xml.replace(tag, set(set(set(tag, 'allowBackup', 'false'), 'fullBackupContent', 'false'), 'dataExtractionRules', '@xml/maata_no_backup'));
await writeFile(file, xml);
const domains = ['root', 'file', 'database', 'sharedpref', 'external'].map(d => `<exclude domain="${d}" path="."/>`).join('');
await mkdir(new URL('res/xml/', main), { recursive: true });
await writeFile(new URL('res/xml/maata_no_backup.xml', main), `<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules><cloud-backup>${domains}</cloud-backup><device-transfer>${domains}</device-transfer></data-extraction-rules>\n`);
console.log('Android backup of chat history disabled in ' + fileURLToPath(file));
