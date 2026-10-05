/**
 * A tiny, defensive protobuf wire-format reader: just enough to read MEXC's public book-ticker
 * frames without pulling in a protobuf library. Field numbers are NOT assumed here; callers look
 * fields up by number (and the numbers were observed on real frames).
 */

export class ProtoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtoError';
  }
}

export interface ProtoField {
  field: number;
  /** 0 varint, 1 fixed64, 2 length-delimited, 5 fixed32. */
  wire: 0 | 1 | 2 | 5;
  /** Value of a varint field (exact up to 2^53). */
  num?: number;
  /** Payload of a length-delimited or fixed-width field. */
  bytes?: Uint8Array;
}

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let value = 0;
  let scale = 1;
  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) throw new ProtoError('varint runs past the end of the buffer');
    const byte = buf[pos++];
    value += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) return [value, pos];
    scale *= 128;
  }
  throw new ProtoError('varint longer than 10 bytes');
}

export function readFields(buf: Uint8Array): ProtoField[] {
  const out: ProtoField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let tag: number;
    [tag, pos] = readVarint(buf, pos);
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) {
      let num: number;
      [num, pos] = readVarint(buf, pos);
      out.push({ field, wire, num });
    } else if (wire === 2) {
      let len: number;
      [len, pos] = readVarint(buf, pos);
      if (pos + len > buf.length) throw new ProtoError('length-delimited field runs past the end of the buffer');
      out.push({ field, wire, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 1 || wire === 5) {
      const len = wire === 1 ? 8 : 4;
      if (pos + len > buf.length) throw new ProtoError('fixed-width field runs past the end of the buffer');
      out.push({ field, wire, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else {
      throw new ProtoError(`unsupported wire type ${wire}`);
    }
  }
  return out;
}

export function readString(f: ProtoField | undefined): string | undefined {
  return f?.bytes ? Buffer.from(f.bytes).toString('utf8') : undefined;
}
