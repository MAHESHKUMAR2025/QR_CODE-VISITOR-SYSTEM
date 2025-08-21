// scripts/generate-qrcode.js
// Usage: node scripts/generate-qrcode.js house123 192.168.1.42

const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');

// Read CLI args
const houseId = process.argv[2] || 'house1';
const host = process.argv[3] || '10.61.198.170'; 

// Pass houseId as query parameter so form auto-fills
const url = `http://${host}:3000/visit.html?houseId=${encodeURIComponent(houseId)}`;

const outDir = path.join(process.cwd(), 'qrcodes');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const file = path.join(outDir, `${houseId}.png`);

QRCode.toFile(file, url, { width: 512 }, (err) => {
  if (err) throw err;
  console.log(`✅ QR saved to ${file}`);
  console.log(`📌 Scanning opens: ${url}`);
});
