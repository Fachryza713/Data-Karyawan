/** Nama file dari header Content-Disposition (null jika tidak ada atau tidak terbaca lintas origin). */
function fileNameFrom(res) {
  const header = res.headers.get('content-disposition') ?? '';
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(header);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1] ?? match[2]);
  } catch {
    return match[2] ?? null;
  }
}

/**
 * Simpan response file (CSV dari apiRequest) ke perangkat user. Byte disimpan
 * apa adanya, termasuk BOM UTF-8 dari server supaya Excel membaca aksara dengan benar.
 * Mengembalikan Blob yang disimpan.
 */
export async function saveResponseAsFile(res, fallbackName) {
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameFrom(res) ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return blob;
}
