import fs from 'node:fs';

const file = './data/ledger.json';

if (!fs.existsSync(file)) {
  console.log('JSON LEDGER NOT FOUND');
  process.exit(0);
}

const data = JSON.parse(fs.readFileSync(file, 'utf8'));

console.log('JSON FILE SIZE:', fs.statSync(file).size, 'bytes');
console.log('TOP-LEVEL KEYS:', Object.keys(data));

for (const [key, value] of Object.entries(data)) {
  if (Array.isArray(value)) {
    console.log(`${key}: ${value.length}`);
  } else if (value && typeof value === 'object') {
    console.log(`${key}: object; keys=${Object.keys(value).length}`);
  }
}
