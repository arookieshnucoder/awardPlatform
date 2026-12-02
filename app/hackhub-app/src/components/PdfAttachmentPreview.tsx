export function PdfAttachmentPreview({ url, title }: { url: string; title: string }) {
  return <iframe title={title} src={url}
    style={{ display: 'block', position: 'static', width: '100%', maxWidth: '100%', height: 560, border: '1px solid #adb5bd', borderRadius: 8 }} />
}
