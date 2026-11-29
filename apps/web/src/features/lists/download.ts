/**
 * Opens a signed URL in a new tab. It answers as an attachment, so the browser
 * downloads it; if the storage ever refuses it, only that tab shows the
 * problem and the list screen the user is working on stays as it is.
 */
export function startDownload(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
}
