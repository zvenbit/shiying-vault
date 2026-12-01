'use strict';

(() => {
  const encoder = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    crcTable[n] = value >>> 0;
  }

  async function blobCrc(blob) {
    const reader = blob.stream().getReader();
    let value = 0xffffffff;
    try {
      while (true) {
        const {done, value: chunk} = await reader.read();
        if (done) break;
        for (const byte of chunk) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
      }
    } finally { reader.releaseLock(); }
    return (value ^ 0xffffffff) >>> 0;
  }

  function u16(value) { return [value & 0xff, value >>> 8 & 0xff]; }
  function u32(value) { return [value & 0xff, value >>> 8 & 0xff, value >>> 16 & 0xff, value >>> 24 & 0xff]; }
  function header(signature, fields) {
    const bytes = [...u32(signature)];
    for (const [size, value] of fields) bytes.push(...(size === 2 ? u16(value) : u32(value)));
    return new Uint8Array(bytes);
  }
  function safeEntryName(value) {
    const name = String(value || '').replace(/\\/g, '/').replace(/^\/+|\.\.(?=\/|$)/g, '_');
    if (!name || name.length > 220 || name.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error('ZIP 内部文件名无效');
    }
    return name;
  }

  async function pack(entries) {
    const parts = [], central = [], names = new Set();
    let offset = 0, total = 0;
    const now = new Date();
    const dosTime = now.getHours() << 11 | now.getMinutes() << 5 | Math.floor(now.getSeconds() / 2);
    const dosDate = Math.max(0, now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
    for (const entry of entries) {
      const name = safeEntryName(entry.name);
      if (names.has(name)) throw new Error(`ZIP 文件名重复：${name}`);
      names.add(name);
      const nameBytes = encoder.encode(name);
      const data = entry.data instanceof Blob ? entry.data : new Blob([String(entry.data ?? '')], {type: entry.mime || 'text/plain;charset=utf-8'});
      if (data.size > 0xffffffff || offset + data.size > 0xffffffff) throw new Error('单篇作品素材超过 ZIP 格式支持的大小');
      total += data.size;
      if (total > 1024 * 1024 * 1024) throw new Error('单篇作品超过 1 GB，无法安全打包');
      const crc = await blobCrc(data);
      // ZIP local file header, stored (uncompressed) with the UTF-8 name flag.
      const local = header(0x04034b50, [[2, 20], [2, 0x0800], [2, 0], [2, dosTime], [2, dosDate],
        [4, crc], [4, data.size], [4, data.size], [2, nameBytes.length], [2, 0]]);
      parts.push(local, nameBytes, data);
      const directory = header(0x02014b50, [[2, 20], [2, 20], [2, 0x0800], [2, 0], [2, dosTime], [2, dosDate],
        [4, crc], [4, data.size], [4, data.size], [2, nameBytes.length], [2, 0], [2, 0], [2, 0],
        [2, 0], [4, 0], [4, offset]]);
      central.push(directory, nameBytes);
      offset += local.length + nameBytes.length + data.size;
    }
    if (!parts.length) throw new Error('ZIP 没有可保存的文件');
    const directorySize = central.reduce((sum, part) => sum + (part.byteLength ?? part.size), 0);
    const end = header(0x06054b50, [[2, 0], [2, 0], [2, names.size], [2, names.size],
      [4, directorySize], [4, offset], [2, 0]]);
    return new Blob([...parts, ...central, end], {type: 'application/zip'});
  }

  globalThis.ShiYingZip = {pack};
})();
