#!/usr/bin/env node
// Apicize parameter encryption/decryption helper.
//
// Mirrors the Apicize Rust implementation (AES-256-GCM + PBKDF2-HMAC-SHA256).
// Encrypted blob layout (Base64, standard alphabet WITH padding):
//   nonce(12) || salt(16) || checksum(32) || ciphertext || gcmTag(16)
//
// Usage:
//   node crypto.mjs encrypt   # reads plaintext from stdin, writes Base64 blob to stdout
//   node crypto.mjs decrypt   # reads Base64 blob from stdin, writes plaintext to stdout
//
// The password is read from the APICIZE_CRYPTO_PWD environment variable.
// (Pass the relevant password through it: the private-file password for
//  .apicize-priv entries, or the vault password for globals.json entries.)

import crypto from 'node:crypto';

const SALT_LEN = 16;
const NONCE_LEN = 12;
const CHECKSUM_LEN = 32;
const KEY_LEN = 32;
const TAG_LEN = 16;
const PBKDF2_ITERATIONS = 100_000;

function deriveKey(password, salt) {
  return crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LEN, 'sha256');
}

function encrypt(plaintext, password) {
  const salt = crypto.randomBytes(SALT_LEN);
  const nonce = crypto.randomBytes(NONCE_LEN);
  const checksum = crypto.createHash('sha256').update(plaintext, 'utf8').digest();

  const key = deriveKey(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag(); // appended to the ciphertext, matching the aes-gcm crate

  const combined = Buffer.concat([nonce, salt, checksum, ciphertext, tag]);
  return combined.toString('base64');
}

function decrypt(blobBase64, password) {
  const data = Buffer.from(blobBase64.trim(), 'base64');
  const min = NONCE_LEN + SALT_LEN + CHECKSUM_LEN + TAG_LEN;
  if (data.length < min) {
    throw new Error(`encrypted blob too short (${data.length} bytes, need at least ${min})`);
  }

  let o = 0;
  const nonce = data.subarray(o, (o += NONCE_LEN));
  const salt = data.subarray(o, (o += SALT_LEN));
  const checksum = data.subarray(o, (o += CHECKSUM_LEN));
  const rest = data.subarray(o);
  const ciphertext = rest.subarray(0, rest.length - TAG_LEN);
  const tag = rest.subarray(rest.length - TAG_LEN);

  const key = deriveKey(password, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);

  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('decryption failed (wrong password or corrupted data)');
  }

  const actual = crypto.createHash('sha256').update(plaintext).digest();
  if (!actual.equals(checksum)) {
    throw new Error('checksum mismatch after decryption');
  }
  return plaintext.toString('utf8');
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', reject);
  });
}

async function main() {
  const mode = process.argv[2];
  if (mode !== 'encrypt' && mode !== 'decrypt') {
    process.stderr.write('Usage: node crypto.mjs <encrypt|decrypt>  (password from APICIZE_CRYPTO_PWD, data from stdin)\n');
    process.exit(2);
  }
  const password = process.env.APICIZE_CRYPTO_PWD;
  if (password === undefined || password === '') {
    process.stderr.write('error: APICIZE_CRYPTO_PWD environment variable is not set\n');
    process.exit(2);
  }

  const input = await readStdin();
  try {
    const out = mode === 'encrypt' ? encrypt(input, password) : decrypt(input, password);
    process.stdout.write(out);
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    process.exit(1);
  }
}

main();
