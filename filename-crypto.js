// CRYPT1: PBKDF2-SHA256 (600000), salt[16] | IV[12] | AES-256-GCM ciphertext/tag.
// The visible suffix is authenticated; ~ cannot occur in a base64url token.
async function filenameKey(password, salt) {
    if (!globalThis.crypto?.subtle) throw new Error('Šifrování vyžaduje HTTPS nebo localhost a podporu Web Crypto.');
    if (!password) throw new Error('Zadejte heslo.');
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
        material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function filenameTags(source) {
    const stem = source.split('/').pop().replace(/\.[^.]*$/, '');
    const episode = stem.match(/s[\s._-]*\d{1,2}[\s._-]*e[\s._-]*\d{1,2}/i)?.[0].replace(/\s/g, '_');
    const quality = stem.match(/(?:4k|8k|\d{3,4}[pi]).*/i)?.[0]
        .replace(/[._-]*trezzor/gi, '').replace(/\s/g, '.')
        .replace(/[^a-z0-9._-]/gi, '');
    return [episode, quality].filter(Boolean).join('_') || 'none';
}

async function encryptOutputFilename(name, password, source) {
    if (!name || /[/\\\x00-\x1f]/.test(name)) throw new Error('Pro šifrování zadejte Output file bez cesty a řídicích znaků.');
    if (name.startsWith('CRYPT1-')) throw new Error('Tento název je již zašifrovaný.');
    if (!globalThis.crypto?.subtle) throw new Error('Šifrování vyžaduje HTTPS nebo localhost a podporu Web Crypto.');
    const suffix = `~${filenameTags(source)}${name.match(/\.[^.]+$/)?.[0] || ''}`;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await filenameKey(password, salt);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv,
        additionalData: new TextEncoder().encode(`CRYPT1${suffix}`) }, key, new TextEncoder().encode(name)));
    const bytes = new Uint8Array(28 + encrypted.length);
    bytes.set(salt); bytes.set(iv, 16); bytes.set(encrypted, 28);
    const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const result = `CRYPT1-${token}${suffix}`;
    if (new TextEncoder().encode(result).length > 255) throw new Error('Zašifrovaný název přesahuje 255 bajtů. Zkraťte Output file nebo tagy ve vstupním názvu.');
    return result;
}

async function decryptOutputFilename(name, password) {
    const match = name.match(/^CRYPT1-([A-Za-z0-9_-]+)(~[^/\\\x00-\x1f]+)$/);
    if (!match) throw new Error('Zadejte platný název ve formátu CRYPT1 (starý CRYPT- není podporován).');
    try {
        const token = match[1].replace(/-/g, '+').replace(/_/g, '/');
        const bytes = Uint8Array.from(atob(token + '='.repeat((4 - token.length % 4) % 4)), c => c.charCodeAt(0));
        if (bytes.length < 45) throw new Error('Invalid payload');
        const key = await filenameKey(password, bytes.slice(0, 16));
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(16, 28),
            additionalData: new TextEncoder().encode(`CRYPT1${match[2]}`) }, key, bytes.slice(28));
        return new TextDecoder('utf-8', { fatal: true }).decode(plain);
    } catch {
        throw new Error('Název nelze obnovit: nesprávné heslo, poškozený název nebo nedostupné Web Crypto.');
    }
}
