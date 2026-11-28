export interface CompressedImageResult {
  preview: string;
  base64: string;
  mimeType: string;
}

/**
 * Compresses large screenshots client-side to JPEG (max 1280px, quality 0.80)
 * so cross-border multimodal uploads stay fast and lightweight while keeping text sharp.
 */
export function compressScreenshotFile(file: File): Promise<CompressedImageResult> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error(`文件「${file.name || '未知文件'}」不是有效的图片格式（支持 PNG/JPG/WEBP）`));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`读取图片「${file.name}」失败`));
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      const toResult = (dataUrl: string, mime: string): CompressedImageResult => {
        const commaIdx = dataUrl.indexOf(',');
        return {
          preview: dataUrl,
          base64: commaIdx > 0 ? dataUrl.slice(commaIdx + 1) : '',
          mimeType: mime,
        };
      };

      const img = new Image();
      img.onload = () => {
        const maxSide = 1280;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const shouldCompress = scale < 1 || file.size > 250 * 1024;
        if (!shouldCompress) {
          resolve(toResult(rawDataUrl, file.type || 'image/png'));
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(toResult(rawDataUrl, file.type || 'image/png'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressedUrl = canvas.toDataURL('image/jpeg', 0.8);
        resolve(toResult(compressedUrl, 'image/jpeg'));
      };
      img.onerror = () => {
        resolve(toResult(rawDataUrl, file.type || 'image/png'));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}
