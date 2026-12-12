export function openExternalUrl(url: string, downloadFilename?: string): void {
  try {
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (popup) return;
  } catch {
    // Fallback below when blocked by iframe sandbox or popup blocker
  }

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  if (downloadFilename) {
    anchor.download = downloadFilename;
  }
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
