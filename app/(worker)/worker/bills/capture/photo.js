// Estimate the paper outline on a small luminance mask. Rotate the original at
// OCR resolution, keeping a margin. Fall back to the full frame on weak edges.
export function paperBounds(pixels, width, height) {
  const gray = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (pixels[4*i] + 2*pixels[4*i+1] + pixels[4*i+2]) / 4;
    histogram[gray[i]]++;
  }
  let bright = 255;
  let count = 0;
  while (bright > 0 && (count += histogram[bright]) < gray.length * 0.12) bright--;
  const threshold = Math.max(95, bright * 0.73);
  const points = [];
  for (let y = 0; y < height; y++) {
    let left = width, right = 0, n = 0;
    for (let x = 0; x < width; x++) {
      if (gray[y * width + x] < threshold) continue;
      left = Math.min(left, x);
      right = x;
      n++;
    }
    if (n > width * 0.15) points.push({ y, left, right });
  }
  const full = { x: width/2, y: height/2, width, height, angle: 0 };
  if (points.length < height * 0.25) return full;
  const middle = points.slice(Math.floor(points.length * 0.2), Math.ceil(points.length * 0.8));
  const center = middle[Math.floor(middle.length / 2)].y;
  let covariance = 0, variance = 0;
  const average = middle.reduce((s, p) => s + (p.left + p.right) / 2, 0) / middle.length;
  for (const p of middle) {
    covariance += (p.y - center) * ((p.left + p.right) / 2 - average);
    variance += (p.y - center) ** 2;
  }
  const angle = Math.atan(covariance / (variance || 1));
  if (Math.abs(angle) > Math.PI / 5) return full;
  const xs = [], ys = [];
  for (const { y, left, right } of points) {
    for (const x of [left, right]) {
      xs.push(x * Math.cos(angle) - y * Math.sin(angle));
      ys.push(y * Math.cos(angle) + x * Math.sin(angle));
    }
  }
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  return {
    x: x * Math.cos(angle) + y * Math.sin(angle),
    y: y * Math.cos(angle) - x * Math.sin(angle),
    width: Math.max(...xs) - Math.min(...xs) + 12,
    height: Math.max(...ys) - Math.min(...ys) + 12,
    angle,
  };
}

export async function preparePhoto(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = Math.round(bitmap.width * scale / 5);
    canvas.height = Math.round(bitmap.height * scale / 5);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const mask = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const box = paperBounds(mask.data, mask.width, mask.height);
    canvas.width = Math.ceil(box.width * 5);
    canvas.height = Math.ceil(box.height * 5);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(box.angle);
    ctx.filter = 'grayscale(1) contrast(1.2)';
    ctx.drawImage(bitmap, -box.x * 5, -box.y * 5, bitmap.width * scale, bitmap.height * scale);
    return await new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Try a different photo.')), 'image/jpeg', 0.92));
  } finally {
    bitmap.close();
  }
}
