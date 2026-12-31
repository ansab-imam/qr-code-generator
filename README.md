# QR Code Generator

A small, dependency-free web app that makes QR codes for a website link, plain text, WiFi login, contact card (vCard), WhatsApp chat, email or phone call. Many free QR sites quietly put their own short link inside the code so they can count your scans, show ads, or switch the code off later. This one puts your content directly into the code: no tracking, no redirect, no expiry. Pick your colours, error-correction level, size and quiet zone, then download a PNG or SVG. It is aimed at small businesses, event organisers and anyone who wants a QR code they fully own. The QR encoder is written from scratch and included in the repo. Everything runs in the browser; nothing is sent anywhere.

## Screenshot

![Screenshot](docs/screenshot.jpg)

## Features

- Seven types: website link, plain text, WiFi login, contact card (vCard 3.0), WhatsApp chat, email and phone
- WiFi codes in the standard `WIFI:T:WPA;S:...;P:...;;` format, with `\ ; , : "` escaped correctly, plus WEP, open and hidden networks
- WhatsApp links in the `https://wa.me/<number>?text=...` format, with the number cleaned to digits and the message URL-encoded
- Email codes as `mailto:` links with optional subject and message, phone codes as `tel:` links
- Foreground and background colour (colour picker or hex code: `#1c2233`, short `#fff`, or without the `#`)
- Warning when the colour contrast is too low to scan reliably, or when the code is light-on-dark
- Error-correction level L, M, Q or H
- Image size up to 256, 512, 1024 or 2048 px, using whole pixels per module so edges stay sharp
- Adjustable quiet zone (the blank border scanners need)
- Download as PNG or SVG, and copy the exact encoded text
- Shows the QR version, module count, pixel size and byte count
- Built-in QR encoder: byte mode (UTF-8), versions 1 to 40, all four error-correction levels, automatic mask selection
- Settings saved in your browser (localStorage) and a Reset button
- Responsive down to 375px, keyboard accessible, no frameworks, no build step

## How to use

Open `index.html` directly in a browser. That's it.

If you prefer serving it locally (for example so the clipboard API is available in every browser), run:

```bash
npx serve .
```

and open the URL it prints.

Then:

1. Pick what the code should open: Website, Text, WiFi, Contact, WhatsApp, Email or Phone.
2. Fill in the details. The QR code updates as you type.
3. Adjust colours, error correction, size and quiet zone if you want.
4. Click **Download PNG** or **Download SVG**.

Open **What's inside the code** to see exactly what a phone will read.

## Worked example

A café wants guests to join its WiFi by scanning a code on the table.

| Field | Value |
| --- | --- |
| Type | WiFi |
| Network name | `Northwind Guest` |
| Password | `coffee-2026` |
| Security | WPA / WPA2 / WPA3 |
| Error correction | M |
| Image size | Large (up to 1024 px) |
| Quiet zone | 4 |

The code contains:

```
WIFI:T:WPA;S:Northwind Guest;P:coffee-2026;;
```

and the app shows **Version 4 · 33 × 33 modules · level M · 984 × 984 px · 44 bytes**.

The 44 bytes are more than the 42 that fit in version 3 at level M, so the encoder steps up to version 4 (33 × 33 modules). With a 4-module quiet zone on each side the image is 41 modules across; 1024 ÷ 41 rounds down to 24 px per module, giving a 984 × 984 px PNG.

If the network name were `Cafe;"Main"`, the escaped name in the code would be `Cafe\;\"Main\"`.

## Run tests

Requires Node.js 20 or newer. There are no dependencies to install.

```bash
npm test
```

Tests use Node's built-in `node:test` runner and cover:

- **Payload builders:** WiFi escaping of `\ ; , : "`, open, WEP and hidden networks; vCard 3.0 output, escaping and empty fields; WhatsApp number cleaning and message encoding; `mailto:` subject and body encoding; `tel:` numbers; website links (including rejecting `javascript:` links); invalid input for every type
- **Colour contrast:** hex code parsing (`#rrggbb`, `#rgb`, with or without `#`), contrast ratios and the low, poor and inverted warnings
- **Encoder against the spec:** byte capacities, data codeword totals for all 40 versions, the Reed-Solomon worked example, format and version information bits, alignment pattern positions
- **Module size:** known inputs give the expected version and module count (for example `https://example.com` at level M is version 2, 25 × 25), and version boundaries step up by exactly one byte
- **Round trip:** an independent reader in the test file decodes the matrix (format bits, unmasking, zigzag read, error-correction check per block) and gets the original text back for every version 1 to 40 at every level, and for all 8 masks
- **Output:** SVG size, colours and drawn modules, pixel layout and quiet-zone validation

## Project structure

```
.
├── index.html                  Page markup
├── styles.css                  Styles
├── app.js                      UI wiring, preview, PNG/SVG download, clipboard, localStorage
├── qr.js                       Payload builders, contrast check, QR encoder, SVG output (no DOM)
├── tests/
│   ├── payloads.test.mjs       Payload and contrast tests
│   └── encoder.test.mjs        Encoder, round-trip and output tests
├── docs/
│   └── screenshot.jpg          Screenshot used in this README
├── package.json
├── LICENSE
└── README.md
```

`qr.js` is a plain script that registers `globalThis.QR`. That lets the page load it with a normal `<script>` tag (so it works from `file://`, where ES modules are blocked) while the tests load the same file with `import`.

## License

MIT © 2026 Socialist Fox. See [LICENSE](LICENSE).
