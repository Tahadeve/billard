const VERSION = 5;
const SIZE = VERSION * 4 + 17;
const DATA_CODEWORDS = 108;
const ECC_CODEWORDS = 26;

function multiply(x: number, y: number) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function errorCorrection(data: number[]) {
  let generator = [1];
  let root = 1;
  for (let i = 0; i < ECC_CODEWORDS; i++) {
    const next = Array(generator.length + 1).fill(0) as number[];
    for (let j = 0; j < generator.length; j++) {
      next[j] ^= generator[j]!;
      next[j + 1] ^= multiply(generator[j]!, root);
    }
    generator = next;
    root = multiply(root, 2);
  }
  const remainder = [...data, ...Array(ECC_CODEWORDS).fill(0)] as number[];
  for (let i = 0; i < data.length; i++) {
    const factor = remainder[i]!;
    if (factor) for (let j = 0; j < generator.length; j++) remainder[i + j] ^= multiply(generator[j]!, factor);
  }
  return remainder.slice(data.length);
}

export function qrCodeDataUrl(text: string): string {
  const bytes = [...new TextEncoder().encode(text)];
  const bits: number[] = [];
  const appendBits = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  appendBits(0b0100, 4);
  appendBits(bytes.length, 8);
  for (const byte of bytes) appendBits(byte, 8);
  const capacity = DATA_CODEWORDS * 8;
  if (bits.length > capacity) throw new Error("The app address is too long to encode in this match QR code.");
  for (let i = 0; i < Math.min(4, capacity - bits.length); i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  for (let pad = 0; data.length < DATA_CODEWORDS; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  const codewords = [...data, ...errorCorrection(data)];

  const modules = Array.from({ length: SIZE }, () => Array(SIZE).fill(false) as boolean[]);
  const reserved = Array.from({ length: SIZE }, () => Array(SIZE).fill(false) as boolean[]);
  const setFunction = (x: number, y: number, dark: boolean) => { if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) { modules[y]![x] = dark; reserved[y]![x] = true; } };
  const finder = (left: number, top: number) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
      const distance = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      setFunction(left + dx, top + dy, distance !== 2 && distance <= 3);
    }
  };
  finder(0, 0); finder(SIZE - 7, 0); finder(0, SIZE - 7);
  for (let i = 8; i < SIZE - 8; i++) { setFunction(6, i, i % 2 === 0); setFunction(i, 6, i % 2 === 0); }
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFunction(30 + dx, 30 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);

  const formatData = (0b01 << 3) | 0;
  let remainder = formatData << 10;
  for (let bit = 14; bit >= 10; bit--) if ((remainder >>> bit) & 1) remainder ^= 0x537 << (bit - 10);
  const format = ((formatData << 10) | remainder) ^ 0x5412;
  const formatBit = (index: number) => ((format >>> index) & 1) !== 0;
  for (let i = 0; i <= 5; i++) setFunction(8, i, formatBit(i));
  setFunction(8, 7, formatBit(6)); setFunction(8, 8, formatBit(7)); setFunction(7, 8, formatBit(8));
  for (let i = 9; i < 15; i++) setFunction(14 - i, 8, formatBit(i));
  for (let i = 0; i < 8; i++) setFunction(SIZE - 1 - i, 8, formatBit(i));
  for (let i = 8; i < 15; i++) setFunction(8, SIZE - 15 + i, formatBit(i));
  setFunction(8, SIZE - 8, true);

  let bitIndex = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let vertical = 0; vertical < SIZE; vertical++) {
      const y = ((right + 1) & 2) === 0 ? SIZE - 1 - vertical : vertical;
      for (let offset = 0; offset < 2; offset++) {
        const x = right - offset;
        if (!reserved[y]![x]) {
          let dark = bitIndex < codewords.length * 8 && ((codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1) !== 0;
          if ((x + y) % 2 === 0) dark = !dark;
          modules[y]![x] = dark;
          bitIndex++;
        }
      }
    }
  }

  const path: string[] = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (modules[y]![x]) path.push(`M${x} ${y}h1v1h-1z`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${SIZE + 8} ${SIZE + 8}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${SIZE + 8}" height="${SIZE + 8}" fill="#fff"/><path d="${path.join("")}" fill="#102126"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
