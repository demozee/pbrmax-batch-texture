// A ZIP read from disk, one entry at a time. A package of 8K maps runs to a few hundred MB, and JSZip, which
// needs the whole archive in memory, would hold all of it for as long as the import lasts.
import { open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";

const END = 0x06054b50, END64 = 0x06064b50, LOCATOR64 = 0x07064b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
// What a 32-bit field holds when the real number is in a ZIP64 record.
const CUT = 0xffffffff;

export class ZipError extends Error {}
// The entry is whole and well formed, only larger than the caller asked to take.
export class EntryTooLarge extends Error {}

async function readAt(handle, length, position) {
  const buffer = Buffer.alloc(length);
  for (let filled = 0; filled < length; ) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (!bytesRead) throw new ZipError("ZIP 比它的目录所说的短");
    filled += bytesRead;
  }
  return buffer;
}

// The one field asked for, out of the (id, length, value) fields that follow an entry's name.
function extraField(extra, wanted) {
  for (let at = 0; at + 4 <= extra.length; ) {
    const id = extra.readUInt16LE(at), length = extra.readUInt16LE(at + 2);
    if (at + 4 + length > extra.length) return null;
    if (id === wanted) return extra.subarray(at + 4, at + 4 + length);
    at += 4 + length;
  }
  return null;
}

export async function openZip(path) {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    // The end record closes the file, under a comment of at most 64 KB. Its signature can also turn up inside
    // a comment; the record is the one whose comment length reaches the end of the file.
    const tailAt = Math.max(0, size - 65557);
    const tail = await readAt(handle, size - tailAt, tailAt);
    let end = -1;
    for (let at = tail.length - 22; at >= 0; at--) {
      if (tail.readUInt32LE(at) === END && tail.readUInt16LE(at + 20) === tail.length - at - 22) { end = at; break; }
    }
    if (end < 0) throw new ZipError("找不到 ZIP 的结束记录");
    if (tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6)) throw new ZipError("分卷的 ZIP 打不开");
    let count = tail.readUInt16LE(end + 10);
    let directorySize = tail.readUInt32LE(end + 12), directoryAt = tail.readUInt32LE(end + 16);
    // Past 4 GB the numbers sit in the ZIP64 end record, which its locator, just before the end record, names.
    if (count === 0xffff || directorySize === CUT || directoryAt === CUT) {
      const locator = tail.subarray(end - 20, end);
      if (end < 20 || locator.readUInt32LE(0) !== LOCATOR64) throw new ZipError("找不到 ZIP64 的定位记录");
      const record = await readAt(handle, 56, Number(locator.readBigUInt64LE(8)));
      if (record.readUInt32LE(0) !== END64) throw new ZipError("找不到 ZIP64 的结束记录");
      count = Number(record.readBigUInt64LE(32));
      directorySize = Number(record.readBigUInt64LE(40));
      directoryAt = Number(record.readBigUInt64LE(48));
    }
    if (directoryAt + directorySize > size) throw new ZipError("ZIP 的目录超出了文件");
    const directory = await readAt(handle, directorySize, directoryAt);

    const entries = [];
    for (let at = 0, index = 0; index < count; index++) {
      if (at + 46 > directory.length || directory.readUInt32LE(at) !== CENTRAL) throw new ZipError("ZIP 的目录读不出来");
      const nameLength = directory.readUInt16LE(at + 28), extraLength = directory.readUInt16LE(at + 30), commentLength = directory.readUInt16LE(at + 32);
      const flags = directory.readUInt16LE(at + 8), method = directory.readUInt16LE(at + 10);
      const attributes = directory.readUInt32LE(at + 38);
      let compressedSize = directory.readUInt32LE(at + 20), dataSize = directory.readUInt32LE(at + 24), offset = directory.readUInt32LE(at + 42);
      // In a ZIP64 entry the fields that were cut off follow one another in the extra field, each only where
      // its own 32-bit field holds the cut-off value.
      if (dataSize === CUT || compressedSize === CUT || offset === CUT) {
        const zip64 = extraField(directory.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength), 0x0001);
        let used = 0;
        const next = () => {
          if (!zip64 || used + 8 > zip64.length) throw new ZipError("ZIP64 的记录读不出来");
          const value = Number(zip64.readBigUInt64LE(used));
          used += 8;
          return value;
        };
        // The original size comes first in the extra field, before the compressed size.
        if (dataSize === CUT) dataSize = next();
        if (compressedSize === CUT) compressedSize = next();
        if (offset === CUT) offset = next();
      }
      const name = directory.toString("utf8", at + 46, at + 46 + nameLength);
      entries.push({
        name,
        // The DOS directory bit, the Unix directory mode, or the slash a directory's name ends with.
        dir: Boolean(attributes & 0x0010) || name.endsWith("/")
          || ((directory.readUInt16LE(at + 4) >> 8) === 3 && (attributes >>> 16 & 0o170000) === 0o040000),
        encrypted: Boolean(flags & 0x0001), method, dataSize, compressedSize, offset,
      });
      at += 46 + nameLength + extraLength + commentLength;
    }

    const within = (offset, length) => offset + length <= size;
    return {
      entries: entries.map(entry => ({
        dir: entry.dir, name: entry.name,
        // The entry's content, up to `limit` bytes once expanded.
        async read(limit) {
          if (entry.encrypted) throw new ZipError("ZIP 里的文件加了密");
          if (!within(entry.offset, 30)) throw new ZipError("ZIP 里有文件指向压缩包之外");
          const header = await readAt(handle, 30, entry.offset);
          if (header.readUInt32LE(0) !== LOCAL) throw new ZipError("ZIP 里的文件头读不出来");
          // A file header carries its own name and extra field lengths, which need not match the directory's.
          const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
          if (!within(start, entry.compressedSize)) throw new ZipError("ZIP 里有文件指向压缩包之外");
          if (entry.dataSize > limit) throw new EntryTooLarge();
          if (entry.method === 0) {
            if (entry.compressedSize > limit) throw new EntryTooLarge();
            return await readAt(handle, entry.compressedSize, start);
          }
          if (entry.method !== 8) throw new ZipError("ZIP 用了不支持的压缩方式");
          const compressed = await readAt(handle, entry.compressedSize, start);
          try {
            return inflateRawSync(compressed, { maxOutputLength: limit });
          } catch (error) {
            // The directory's size is not always to be trusted; the limit holds all the same.
            if (error.code === "ERR_BUFFER_TOO_LARGE") throw new EntryTooLarge();
            throw new ZipError("ZIP 里的文件解压不出来");
          }
        },
      })),
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}
