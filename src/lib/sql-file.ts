export async function readSqlFile(file: File) {
  if (file.size > 4_000_000) throw new Error("SQL dosyası 4 MB sınırını aşıyor.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le"
    : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error("UTF-8 veya UTF-16 kodlamalı bir SQL dosyası seçin.");
  }
}
