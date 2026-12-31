// UI wiring: reads the form, builds the payload, encodes it with QR.encode,
// shows a live preview, downloads PNG/SVG, and remembers inputs in localStorage.
(function () {
  'use strict';

  const STORAGE_KEY = 'qr-code-generator:v1';
  const DEFAULTS = {
    type: 'url',
    url: 'northwind.example/menu',
    text: 'Table 12 · Order at the counter',
    ssid: 'Northwind Guest', wifiPassword: 'coffee-2026', security: 'WPA', hidden: false,
    firstName: 'Sam', lastName: 'Carter', org: 'Northwind Studio', jobTitle: 'Account Manager',
    vcPhone: '+44 20 7946 0958', vcEmail: 'sam@northwind.example', vcWebsite: 'northwind.example',
    street: '', city: '', region: '', postcode: '', country: '', note: '',
    waPhone: '+44 7700 900123', waMessage: 'Hi, I would like to book a table.',
    mailTo: 'hello@northwind.example', mailSubject: 'Booking enquiry', mailBody: '',
    telPhone: '+44 20 7946 0958',
    fg: '#1c2233', bg: '#ffffff', ecl: 'M', size: '1024', margin: '4',
  };
  const FIELDS = Object.keys(DEFAULTS).filter((k) => k !== 'type');

  const $ = (id) => document.getElementById(id);
  let current = null;

  function load() {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
  }

  function save(state) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
  }

  function readForm() {
    const state = { type: document.querySelector('input[name="type"]:checked').value };
    FIELDS.forEach((k) => { state[k] = $(k).type === 'checkbox' ? $(k).checked : $(k).value; });
    return state;
  }

  function writeForm(state) {
    const radio = document.querySelector(`input[name="type"][value="${state.type}"]`) || document.querySelector('input[name="type"]');
    radio.checked = true;
    FIELDS.forEach((k) => {
      if ($(k).type === 'checkbox') $(k).checked = state[k] === true;
      else $(k).value = state[k];
    });
    syncPickers();
  }

  function syncPickers() {
    [['fg', 'fgPicker'], ['bg', 'bgPicker']].forEach(([text, picker]) => {
      try { $(picker).value = QR.normaliseHex($(text).value); } catch { /* not a valid hex code yet */ }
    });
  }

  // Maps the form's field ids to the names the payload builders expect.
  function payloadFields(s) {
    switch (s.type) {
      case 'url': return { url: s.url };
      case 'text': return { text: s.text };
      case 'wifi': return { ssid: s.ssid, password: s.wifiPassword, security: s.security, hidden: s.hidden };
      case 'vcard': return {
        firstName: s.firstName, lastName: s.lastName, org: s.org, title: s.jobTitle,
        phone: s.vcPhone, email: s.vcEmail, website: s.vcWebsite,
        street: s.street, city: s.city, region: s.region, postcode: s.postcode, country: s.country, note: s.note,
      };
      case 'whatsapp': return { phone: s.waPhone, message: s.waMessage };
      case 'email': return { to: s.mailTo, subject: s.mailSubject, body: s.mailBody };
      case 'phone': return { phone: s.telPhone };
      default: return {};
    }
  }

  function showType(type) {
    document.querySelectorAll('.type-fields').forEach((el) => el.classList.toggle('active', el.dataset.type === type));
    // The WiFi password is not used for open networks.
    $('wifiPassword').disabled = $('security').value === 'nopass';
  }

  function contrastMessage(fg, bg) {
    const c = QR.checkContrast(fg, bg);
    const parts = [];
    if (c.level === 'poor') parts.push(`Contrast is only ${c.ratio}:1. Most phones will not scan this. Make the dots darker or the background lighter (aim for 4.5:1 or more).`);
    else if (c.level === 'low') parts.push(`Contrast is ${c.ratio}:1. New phones may cope, but older cameras and dim light will struggle. Aim for 4.5:1 or more.`);
    if (c.inverted) parts.push('Light dots on a dark background: some scanner apps cannot read inverted codes. Dark on light is safest.');
    return { text: parts.join(' '), level: c.level };
  }

  function render() {
    const state = readForm();
    save(state);
    showType(state.type);
    try {
      const payload = QR.buildPayload(state.type, payloadFields(state));
      const margin = QR.normaliseMargin(state.margin);
      const target = Number(state.size);
      const qr = QR.encode(payload, { ecl: state.ecl });
      const svg = QR.toSvg(qr, { fg: state.fg, bg: state.bg, margin, size: target });
      const layout = QR.pixelLayout(qr.size, margin, target);
      const colours = { fg: QR.normaliseHex(state.fg), bg: QR.normaliseHex(state.bg) };
      current = { state, payload, qr, svg, margin, layout, colours };

      $('preview').innerHTML = svg;
      $('meta').innerHTML = `Version <strong>${qr.version}</strong> · <strong>${qr.size} × ${qr.size}</strong> modules · `
        + `level <strong>${qr.ecl}</strong> · <strong>${layout.pixels} × ${layout.pixels}</strong> px · ${qr.byteLength} bytes`;
      $('payload').textContent = payload;

      const warn = contrastMessage(state.fg, state.bg);
      $('contrast').textContent = warn.text;
      $('contrast').className = `warning${warn.level === 'poor' ? ' poor' : ''}`;
      $('contrast').hidden = !warn.text;

      $('error').hidden = true;
      $('output').hidden = false;
    } catch (err) {
      current = null;
      $('error').textContent = err.message;
      $('error').hidden = false;
      $('output').hidden = true;
    }
  }

  function status(message) { $('copy-status').textContent = message; }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function filename(ext) { return `qr-${current.state.type}.${ext}`; }

  function downloadPng() {
    if (!current) return;
    const { qr, margin, layout, colours } = current;
    const canvas = document.createElement('canvas');
    canvas.width = layout.pixels;
    canvas.height = layout.pixels;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = colours.bg;
    ctx.fillRect(0, 0, layout.pixels, layout.pixels);
    ctx.fillStyle = colours.fg;
    qr.modules.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) ctx.fillRect((x + margin) * layout.scale, (y + margin) * layout.scale, layout.scale, layout.scale);
    }));
    canvas.toBlob((blob) => {
      if (!blob) { status('Could not create the PNG in this browser.'); return; }
      download(blob, filename('png'));
      status(`Saved ${filename('png')} (${layout.pixels} × ${layout.pixels} px).`);
    }, 'image/png');
  }

  function downloadSvg() {
    if (!current) return;
    download(new Blob([current.svg], { type: 'image/svg+xml' }), filename('svg'));
    status(`Saved ${filename('svg')}.`);
  }

  async function copyText() {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.payload);
      status('Encoded text copied.');
    } catch {
      status('Could not copy. Your browser blocked clipboard access.');
    }
  }

  writeForm(load());
  $('qr-form').addEventListener('input', (e) => {
    if (e.target.id === 'fgPicker') $('fg').value = e.target.value;
    if (e.target.id === 'bgPicker') $('bg').value = e.target.value;
    if (e.target.id === 'fg' || e.target.id === 'bg') syncPickers();
    status('');
    render();
  });
  $('qr-form').addEventListener('change', render);
  $('qr-form').addEventListener('submit', (e) => e.preventDefault());
  $('reset').addEventListener('click', () => { writeForm(DEFAULTS); render(); status(''); });
  $('download-png').addEventListener('click', downloadPng);
  $('download-svg').addEventListener('click', downloadSvg);
  $('copy-text').addEventListener('click', copyText);
  render();
})();
