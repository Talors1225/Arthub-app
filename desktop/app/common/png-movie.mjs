// A QuickTime video track with one self-contained PNG sample per frame.
const timescale = 120000;
const ascii = text => Uint8Array.from(text, character => character.charCodeAt(0));

function fields(length, write) {
  const data = new Uint8Array(length);
  write(new DataView(data.buffer), data);
  return data;
}
function words(...values) {
  return fields(values.length * 4, view => values.forEach((value, index) => view.setUint32(index * 4, value)));
}
function atom(type, ...payload) {
  const size = 8 + payload.reduce((sum, part) => sum + part.byteLength, 0);
  const data = new Uint8Array(size);
  new DataView(data.buffer).setUint32(0, size);
  data.set(ascii(type), 4);
  let offset = 8;
  for (const part of payload) {
    data.set(part, offset);
    offset += part.byteLength;
  }
  return data;
}
const fileType = atom('ftyp', ascii('qt  '), words(0), ascii('qt  '));
const matrix = words(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824);

function movieHeader(width, height, sampleSizes, sampleDelta) {
  const duration = sampleSizes.length * sampleDelta;
  const mvhd = atom('mvhd', fields(100, (view, bytes) => {
    view.setUint32(12, timescale);
    view.setUint32(16, duration);
    view.setUint32(20, 65536);
    view.setUint16(24, 256);
    bytes.set(matrix, 36);
    view.setUint32(96, 2);
  }));
  const tkhd = atom('tkhd', fields(84, (view, bytes) => {
    view.setUint32(0, 7);
    view.setUint32(12, 1);
    view.setUint32(20, duration);
    bytes.set(matrix, 40);
    view.setUint32(76, width * 65536);
    view.setUint32(80, height * 65536);
  }));
  const mdhd = atom('mdhd', words(0, 0, 0, timescale, duration, 0));
  const hdlr = atom('hdlr', words(0), ascii('mhlrvide'), words(0, 0, 0), new Uint8Array([5]), ascii('Video'));
  const vmhd = atom('vmhd', words(1, 0, 0));
  const dinf = atom('dinf', atom('dref', words(0, 1), atom('url ', words(1))));
  const png = atom('png ', fields(78, (view, bytes) => {
    view.setUint16(6, 1); // Data reference index.
    view.setUint16(24, width);
    view.setUint16(26, height);
    view.setUint32(28, 72 * 65536);
    view.setUint32(32, 72 * 65536);
    view.setUint16(40, 1);
    bytes.set(new Uint8Array([3, ...ascii('PNG')]), 42);
    view.setUint16(74, 32);
    view.setInt16(76, -1);
  }));
  const stsd = atom('stsd', words(0, 1), png);
  const stts = atom('stts', words(0, 1, sampleSizes.length, sampleDelta));
  const stsc = atom('stsc', words(0, 1, 1, sampleSizes.length, 1));
  const sizes = fields(sampleSizes.length * 4, view => sampleSizes.forEach((size, index) => view.setUint32(index * 4, size)));
  const stsz = atom('stsz', words(0, 0, sampleSizes.length), sizes);
  const co64 = atom('co64', words(0, 1), fields(8, view => view.setBigUint64(0, BigInt(fileType.byteLength + 16))));
  const stbl = atom('stbl', stsd, stts, stsc, stsz, co64);
  return atom('moov', mvhd, atom('trak', tkhd, atom('mdia', mdhd, hdlr, atom('minf', vmhd, dinf, stbl))));
}

function mediaHeader(bytes) {
  return fields(16, (view, data) => {
    view.setUint32(0, 1);
    data.set(ascii('mdat'), 4);
    view.setBigUint64(8, BigInt(16 + bytes));
  });
}

export function pngMovieMemoryLimit() {
  const limited = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4);
  return (limited ? 160 : 1024) * 1048576;
}

export async function encodePngMovie({ canvas, plan, draw, signal, onProgress, writable = null }) {
  const check = () => { if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError'); };
  const width = canvas.width, height = canvas.height;
  const sampleDelta = Math.max(1, Math.round(timescale / (plan.fps || 60)));
  const samples = [], lengths = [], memoryLimit = pngMovieMemoryLimit();
  let bytes = 0, poster, finished = false, lastReport = 0;
  try {
    if (width < 1 || height < 1 || width > 65535 || height > 65535 || sampleDelta * plan.frames > 0xffffffff)
      throw new Error('当前尺寸或时长超出 PNG 无损 MOV 的封装范围');
    if (writable) {
      await writable.write(fileType);
      await writable.write(mediaHeader(0));
    }
    for (let index = 0; index < plan.frames; index++) {
      check();
      draw(plan.timeAt(index));
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      check();
      if (!png?.size) throw new Error('设备无法生成无损视频帧，请减小尺寸');
      poster ??= png;
      bytes += png.size;
      lengths.push(png.size);
      if (writable) await writable.write(png);
      else {
        if (bytes > memoryLimit) throw new Error(`当前浏览器的无损导出超过 ${memoryLimit / 1048576} MiB 缓冲，请缩短动作或降低帧率、尺寸`);
        samples.push(png);
      }
      if (onProgress) {
        const now = performance.now(), last = index === plan.frames - 1;
        if (!index || last || now - lastReport >= 80) {
          lastReport = now;
          await onProgress((index + 1) / plan.frames);
        }
      }
    }
    check();
    const moov = movieHeader(width, height, lengths, sampleDelta);
    const duration = plan.frames * sampleDelta / timescale;
    const size = fileType.byteLength + 16 + bytes + moov.byteLength;
    let blob;
    if (writable) {
      await writable.write(moov);
      await writable.write({ type: 'write', position: fileType.byteLength, data: mediaHeader(bytes) });
      check();
      await writable.close();
    } else blob = new Blob([fileType, mediaHeader(bytes), ...samples, moov], { type: 'video/quicktime' });
    finished = true;
    return { blob, poster, size, duration, fps: timescale / sampleDelta, extension: 'mov', label: 'MOV' };
  } finally {
    if (writable && !finished) await writable.abort().catch(() => {});
  }
}
