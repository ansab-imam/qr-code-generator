import test from 'node:test';
import assert from 'node:assert/strict';

// qr.js is a classic script that registers itself on globalThis.
await import('../qr.js');
const {
  buildPayload, buildUrl, buildText, buildWifi, buildVcard, buildWhatsapp, buildEmail, buildPhone,
  escapeWifi, escapeVcard, normalisePhone, normaliseHex, contrastRatio, checkContrast,
} = globalThis.QR;

// --- Website link ------------------------------------------------------------

test('url: adds https:// when the scheme is missing', () => {
  assert.equal(buildUrl({ url: 'northwind.example/menu' }), 'https://northwind.example/menu');
});

test('url: keeps http and https links, including query strings', () => {
  assert.equal(buildUrl({ url: 'http://example.com' }), 'http://example.com/');
  assert.equal(buildUrl({ url: ' https://example.com/a?b=1&c=2 ' }), 'https://example.com/a?b=1&c=2');
});

test('url: rejects other schemes, hosts without a dot and empty input', () => {
  assert.throws(() => buildUrl({ url: 'javascript:alert(1)' }), /http:\/\/ or https:\/\//);
  assert.throws(() => buildUrl({ url: 'ftp://example.com' }), /http:\/\/ or https:\/\//);
  assert.throws(() => buildUrl({ url: 'localhost' }), /not a valid web address/);
  assert.throws(() => buildUrl({ url: '   ' }), /Enter a web address/);
  assert.throws(() => buildUrl({}), /Enter a web address/);
});

// --- Plain text --------------------------------------------------------------

test('text: kept exactly as typed, including new lines and edge spaces', () => {
  assert.equal(buildText({ text: '  Table 4\nNorthwind Studio ' }), '  Table 4\nNorthwind Studio ');
});

test('text: rejects empty or whitespace-only text', () => {
  assert.throws(() => buildText({ text: ' \n ' }), /Enter some text/);
  assert.throws(() => buildText({}), /Enter some text/);
});

// --- WiFi --------------------------------------------------------------------

test('wifi: standard WPA network', () => {
  assert.equal(
    buildWifi({ ssid: 'Northwind Guest', password: 'coffee-2026', security: 'WPA' }),
    'WIFI:T:WPA;S:Northwind Guest;P:coffee-2026;;',
  );
});

test('wifi: escapes backslash, semicolon, comma, colon and double quote', () => {
  assert.equal(escapeWifi('a\\b;c,d:e"f'), 'a\\\\b\\;c\\,d\\:e\\"f');
  assert.equal(
    buildWifi({ ssid: 'Cafe;"Main"', password: 'p:a,s;s\\word' }),
    'WIFI:T:WPA;S:Cafe\\;\\"Main\\";P:p\\:a\\,s\\;s\\\\word;;',
  );
});

test('wifi: leaves other punctuation and unicode alone', () => {
  assert.equal(escapeWifi("Sam's Café & Bar!"), "Sam's Café & Bar!");
});

test('wifi: open network omits the password, hidden flag is added', () => {
  assert.equal(buildWifi({ ssid: 'Lobby', password: 'ignored', security: 'nopass' }), 'WIFI:T:nopass;S:Lobby;;');
  assert.equal(
    buildWifi({ ssid: 'Back Office', password: 'longenough', security: 'WPA', hidden: true }),
    'WIFI:T:WPA;S:Back Office;P:longenough;H:true;;',
  );
  assert.equal(buildWifi({ ssid: 'X', password: 'longenough', hidden: false }), 'WIFI:T:WPA;S:X;P:longenough;;');
});

test('wifi: WEP key accepted at any length', () => {
  assert.equal(buildWifi({ ssid: 'Old', password: 'abcde', security: 'WEP' }), 'WIFI:T:WEP;S:Old;P:abcde;;');
});

test('wifi: does not trim spaces that are part of the name or password', () => {
  assert.equal(buildWifi({ ssid: ' Spaced ', password: ' pass word ' }), 'WIFI:T:WPA;S: Spaced ;P: pass word ;;');
});

test('wifi: invalid input', () => {
  assert.throws(() => buildWifi({ ssid: '', password: 'longenough' }), /network name/);
  assert.throws(() => buildWifi({ ssid: 'Home', password: 'short' }), /8 to 63/);
  assert.throws(() => buildWifi({ ssid: 'Home', password: 'x'.repeat(64) }), /8 to 63/);
  assert.throws(() => buildWifi({ ssid: 'Home', password: '', security: 'WEP' }), /WEP key/);
  assert.throws(() => buildWifi({ ssid: 'Home', password: 'longenough', security: 'WPA3' }), /Security/);
});

// --- vCard -------------------------------------------------------------------

test('vcard: full contact as vCard 3.0 with CRLF line endings', () => {
  const card = buildVcard({
    firstName: 'Sam', lastName: 'Carter', org: 'Northwind Studio', title: 'Account Manager',
    phone: '+44 20 7946 0958', email: 'sam@northwind.example', website: 'northwind.example',
    street: '12 Harbour Road', city: 'Bristol', region: '', postcode: 'BS1 4AA', country: 'United Kingdom',
    note: 'Met at the spring trade fair',
  });
  assert.equal(card, [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:Carter;Sam;;;',
    'FN:Sam Carter',
    'ORG:Northwind Studio',
    'TITLE:Account Manager',
    'TEL;TYPE=CELL:+442079460958',
    'EMAIL;TYPE=INTERNET:sam@northwind.example',
    'URL:https://northwind.example/',
    'ADR;TYPE=WORK:;;12 Harbour Road;Bristol;;BS1 4AA;United Kingdom',
    'NOTE:Met at the spring trade fair',
    'END:VCARD',
  ].join('\r\n'));
});

test('vcard: escapes commas, semicolons, backslashes and new lines', () => {
  assert.equal(escapeVcard('A, B; C\\D\nE'), 'A\\, B\\; C\\\\D\\nE');
  const card = buildVcard({ firstName: 'Sam', org: 'Carter, Lee; Partners', note: 'Line one\r\nLine two' });
  assert.match(card, /\r\nORG:Carter\\, Lee\\; Partners\r\n/);
  assert.match(card, /\r\nNOTE:Line one\\nLine two\r\n/);
});

test('vcard: empty fields are left out, company alone is enough', () => {
  const card = buildVcard({ org: 'Northwind Studio' });
  assert.equal(card, 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:;;;;\r\nFN:Northwind Studio\r\nORG:Northwind Studio\r\nEND:VCARD');
  assert.ok(!/TEL|EMAIL|URL|ADR|NOTE|TITLE/.test(card));
});

test('vcard: first name only', () => {
  assert.match(buildVcard({ firstName: 'Sam' }), /\r\nN:;Sam;;;\r\nFN:Sam\r\n/);
});

test('vcard: invalid input', () => {
  assert.throws(() => buildVcard({}), /name or a company/);
  assert.throws(() => buildVcard({ firstName: 'Sam', email: 'not-an-email' }), /Email address/);
  assert.throws(() => buildVcard({ firstName: 'Sam', phone: 'call me' }), /Phone number/);
  assert.throws(() => buildVcard({ firstName: 'Sam', website: 'javascript:alert(1)' }), /http/);
});

// --- WhatsApp ----------------------------------------------------------------

test('whatsapp: digits only, message URL-encoded', () => {
  assert.equal(
    buildWhatsapp({ phone: '+44 7700 900123', message: 'Hi Sam, is the 3pm table free?' }),
    'https://wa.me/447700900123?text=Hi%20Sam%2C%20is%20the%203pm%20table%20free%3F',
  );
});

test('whatsapp: strips 00 international prefix, brackets and dashes', () => {
  assert.equal(buildWhatsapp({ phone: '0044 (7700) 900-123' }), 'https://wa.me/447700900123');
});

test('whatsapp: no text parameter when the message is blank; unicode and & encoded', () => {
  assert.equal(buildWhatsapp({ phone: '15551234567', message: '   ' }), 'https://wa.me/15551234567');
  assert.equal(buildWhatsapp({ phone: '15551234567', message: 'Café & cake\n🙂' }),
    'https://wa.me/15551234567?text=Caf%C3%A9%20%26%20cake%0A%F0%9F%99%82');
});

test('whatsapp: invalid input', () => {
  assert.throws(() => buildWhatsapp({ phone: '' }), /country code/);
  assert.throws(() => buildWhatsapp({ phone: '12345' }), /7 to 15/);
  assert.throws(() => buildWhatsapp({ phone: '1'.repeat(16) }), /7 to 15/);
  assert.throws(() => buildWhatsapp({ phone: '+44 77OO 900123' }), /digits/);
});

// --- Email -------------------------------------------------------------------

test('email: mailto with subject and body, spaces as %20', () => {
  assert.equal(
    buildEmail({ to: 'hello@northwind.example', subject: 'Booking enquiry', body: 'Hi team,\nTable for 4 on Friday?' }),
    'mailto:hello@northwind.example?subject=Booking%20enquiry&body=Hi%20team%2C%0D%0ATable%20for%204%20on%20Friday%3F',
  );
});

test('email: address only, and & or ? in the subject cannot break the link', () => {
  assert.equal(buildEmail({ to: 'sam@example.com' }), 'mailto:sam@example.com');
  assert.equal(buildEmail({ to: 'sam@example.com', subject: 'Q&A?' }), 'mailto:sam@example.com?subject=Q%26A%3F');
  assert.equal(buildEmail({ to: 'sam@example.com', body: 'Only a body' }), 'mailto:sam@example.com?body=Only%20a%20body');
});

test('email: invalid input', () => {
  assert.throws(() => buildEmail({ to: '' }), /Enter an email/);
  assert.throws(() => buildEmail({ to: 'sam@example' }), /not valid/);
  assert.throws(() => buildEmail({ to: 'sam example.com' }), /not valid/);
});

// --- Phone -------------------------------------------------------------------

test('phone: tel link keeps one leading +', () => {
  assert.equal(buildPhone({ phone: '+1 (555) 010-4477' }), 'tel:+15550104477');
  assert.equal(buildPhone({ phone: '020 7946 0958' }), 'tel:02079460958');
  assert.equal(normalisePhone('+44+20'), '+4420');
});

test('phone: short codes allowed, letters and empty input rejected', () => {
  assert.equal(buildPhone({ phone: '999' }), 'tel:999');
  assert.throws(() => buildPhone({ phone: '' }), /Enter a phone number/);
  assert.throws(() => buildPhone({ phone: '12' }), /3 to 15/);
  assert.throws(() => buildPhone({ phone: '1-800-FLOWERS' }), /digits/);
});

// --- Dispatcher --------------------------------------------------------------

test('buildPayload routes by type and rejects unknown types', () => {
  assert.equal(buildPayload('phone', { phone: '999' }), 'tel:999');
  assert.equal(buildPayload('text', { text: 'hi' }), 'hi');
  assert.throws(() => buildPayload('sms', {}), /Unknown QR type/);
});

// --- Contrast ----------------------------------------------------------------

test('contrast: black on white is 21:1, same colour is 1:1', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff') * 100) / 100, 21);
  assert.equal(contrastRatio('#0f766e', '#0f766e'), 1);
  assert.deepEqual(checkContrast('#000000', '#ffffff'), { ratio: 21, level: 'ok', inverted: false });
});

test('contrast: flags low and poor contrast and light-on-dark codes', () => {
  assert.equal(checkContrast('#0f766e', '#ffffff').level, 'ok'); // 5.47:1
  assert.equal(checkContrast('#0f766e', '#ffffff').ratio, 5.47);
  assert.equal(checkContrast('#767676', '#ffffff').level, 'ok'); // 4.54:1, just above 4.5
  assert.equal(checkContrast('#777777', '#ffffff').level, 'low'); // 4.48:1, just below
  assert.equal(checkContrast('#888888', '#ffffff').level, 'low'); // 3.54:1
  assert.equal(checkContrast('#aaaaaa', '#ffffff').level, 'poor'); // 2.32:1
  assert.equal(checkContrast('#ffffff', '#000000').inverted, true);
});

test('colour: accepts #rrggbb, #rgb and codes without the #, in any case', () => {
  assert.equal(normaliseHex('#1c2233'), '#1c2233');
  assert.equal(normaliseHex('#1C2233'), '#1c2233');
  assert.equal(normaliseHex('1c2233'), '#1c2233');
  assert.equal(normaliseHex('#fff'), '#ffffff');
  assert.equal(normaliseHex('F0a'), '#ff00aa');
  assert.equal(normaliseHex(' #000 '), '#000000');
  assert.deepEqual(checkContrast('#fff', '000'), checkContrast('#ffffff', '#000000'));
});

test('colour: rejects anything that is not a 3- or 6-digit hex code', () => {
  for (const bad of ['red', '', '#ff', '#ffff', '#fffffff', '#ggg', '##fff', '#12345']) {
    assert.throws(() => normaliseHex(bad), /hex code/, bad);
  }
  assert.throws(() => checkContrast('red', '#000000'), /hex code/);
});
