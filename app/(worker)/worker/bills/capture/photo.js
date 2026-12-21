// Fit a straight edge to the outer pixels of one connected region. Use
// agreement along the edge so a reflection touching the paper can't pull
// the whole crop out to the farthest bright pixel.
function fitEdge(points, minimum = 12) {
  const step = Math.max(1, Math.floor(points.length / 16));
  let best = [];
  for (let i = 0; i < points.length; i += step) {
    for (let j = i + 3 * step; j < points.length; j += step) {
      const [x, y] = points[i];
      const slope = (points[j][1] - y) / (points[j][0] - x);
      if (Math.abs(slope) > 0.9) continue;
      const near = points.filter(([u, v]) => Math.abs(v - y - slope * (u - x)) < 2);
      if (near.length > best.length) best = near;
    }
  }
  if (best.length < Math.max(minimum, points.length * 0.35)) return null;

  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of best) {
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const slope = (sxy - sx * sy / best.length) / (sxx - sx * sx / best.length);
  return { slope, intercept: (sy - slope * sx) / best.length, support: best.length };
}

function intersect(side, end) {
  const x = (side.intercept + side.slope * end.intercept) / (1 - side.slope * end.slope);
  return { x, y: end.slope * x + end.intercept };
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function validCorners(points) {
  return points.every((a, i) => {
    const b = points[(i + 1) % 4];
    const c = points[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.015;
  });
}

function outline(region, width, height) {
  const left = new Int32Array(height).fill(width);
  const right = new Int32Array(height).fill(-1);
  const top = new Int32Array(width).fill(height);
  const bottom = new Int32Array(width).fill(-1);
  for (const i of region) {
    const x = i % width, y = Math.floor(i / width);
    left[y] = Math.min(left[y], x);
    right[y] = Math.max(right[y], x);
    top[x] = Math.min(top[x], y);
    bottom[x] = Math.max(bottom[x], y);
  }
  const rows = Array.from(right.keys()).filter(y => right[y] >= 0);
  const cols = Array.from(bottom.keys()).filter(x => bottom[x] >= 0);
  // Allow a fraction of a mask pixel for the softened edge of the paper.
  const margin = 0.55;
  const leftEdge = fitEdge(rows.map(y => [y, left[y] - margin]));
  const rightEdge = fitEdge(rows.map(y => [y, right[y] + margin]));
  const topEdge = fitEdge(cols.map(x => [x, top[x] - margin]));
  const bottomEdge = fitEdge(cols.map(x => [x, bottom[x] + margin]));
  if (!leftEdge || !rightEdge || !topEdge || !bottomEdge) return null;

  const corners = [
    intersect(leftEdge, topEdge), intersect(rightEdge, topEdge),
    intersect(rightEdge, bottomEdge), intersect(leftEdge, bottomEdge),
  ];
  const normalized = corners.map(({x, y}) => ({ x: (x + 0.5) / width, y: (y + 0.5) / height }));
  if (!validCorners(normalized) || normalized.some(({x,y}) => x < .005 || x > .995 || y < .005 || y > .995)) return null;
  const [tl, tr, br, bl] = corners;
  const w = (distance(tl, tr) + distance(bl, br)) / 2;
  const h = (distance(tl, bl) + distance(tr, br)) / 2;
  const fill = region.length / (w * h);
  if (fill < 0.65 || fill > 1.18 || w > h * 1.45 || w < h * 0.16) return null;
  const support = (leftEdge.support + rightEdge.support + topEdge.support + bottomEdge.support) / (2 * (w + h));
  if (support < 0.65) return null;
  return {
    corners: normalized, width: w, height: h,
    angle: Math.atan((leftEdge.slope + rightEdge.slope) / 2),
    score: w * h * support * Math.min(fill, 1 / fill),
  };
}

// A small blurred mask suppresses the pattern on stone while keeping paper
// edges. Try several brightness levels for shaded or faded slips.
export function paperBounds(pixels, width, height) {
  const gray = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (pixels[4*i] + 2*pixels[4*i+1] + pixels[4*i+2]) / 4;
    histogram[gray[i]]++;
  }
  let bright = 255, count = 0;
  while (bright > 0 && (count += histogram[bright]) < gray.length * .1) bright--;
  const queue = new Int32Array(gray.length);
  const candidates = [];
  for (const delta of [10, 27, 48, 72]) {
    const threshold = Math.max(100, bright - delta);
    const mask = gray.map(value => Number(value >= threshold));
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start]) continue;
      let size = 1;
      queue[0] = start;
      mask[start] = 0;
      for (let head = 0; head < size; head++) {
        const i = queue[head];
        const x = i % width;
        for (const next of [i-width, i+width, x ? i-1 : -1, x < width-1 ? i+1 : -1]) {
          if (mask[next]) {
            queue[size++] = next;
            mask[next] = 0;
          }
        }
      }
      if (size < mask.length * .07 || size > mask.length * .94) continue;
      const candidate = outline(queue.subarray(0, size), width, height);
      if (candidate) candidates.push(candidate);
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best) return null;
  // Several brightness levels can produce the same rectangle. Two different
  // slips with similar scores need a worker to choose which one to read.
  const ambiguous = candidates.some(candidate => candidate.score >= best.score * .8 &&
    candidate.corners.some((p, i) => distance(p, best.corners[i]) > .15));
  if (ambiguous) return null;
  return extendShadowedPaper(best, gray, width, height);
}

// A shadow can cross a brightness threshold in the middle of a slip.
// Look for a stronger paper-to-counter transition along its lower edge.
// Require agreement across the slip so a single text row cannot extend it.
function extendShadowedPaper(box, gray, width, height) {
  const [tl, tr, br, bl] = box.corners;
  const points = [];
  const span = Math.max(2, Math.round(height / 120));
  for (let step = 1; step < 10; step++) {
    const u = step / 10;
    const x = Math.round((bl.x + u * (br.x - bl.x)) * width);
    const bottom = Math.round((bl.y + u * (br.y - bl.y)) * height);
    const end = Math.min(height - span, bottom + Math.round(box.height));
    if (bottom < span || gray[(bottom + span) * width + x] < 65) continue;
    let bestDrop = 30;
    let edge = null;
    for (let y = bottom + span; y < end; y++) {
      const drop = gray[(y-span)*width+x] - gray[(y+span)*width+x];
      if (drop > bestDrop) {
        bestDrop = drop;
        edge = y;
      }
    }
    if (edge !== null) points.push([x, edge]);
  }
  if (points.length < 7) return box;
  const edge = fitEdge(points, 7);
  if (!edge) return box;
  const extend = (top, bottom) => {
    const slope = (bottom.x - top.x) / (bottom.y - top.y);
    const y = (edge.slope * width * (bottom.x - bottom.y * slope) + edge.intercept) /
      (height - edge.slope * width * slope);
    return { x: bottom.x + slope * (y - bottom.y), y };
  };
  const corners = [tl, tr, extend(tr, br), extend(tl, bl)];
  if (corners[2].y <= br.y + .02 || corners[3].y <= bl.y + .02 ||
      corners.some(p => p.y >= 1 || p.x <= 0 || p.x >= 1) || !validCorners(corners)) return box;
  return { ...box, corners };
}

function detect(bitmap) {
  const mask = document.createElement('canvas');
  const scale = Math.min(1, 400 / Math.max(bitmap.width, bitmap.height));
  mask.width = Math.max(1, Math.round(bitmap.width * scale));
  mask.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = mask.getContext('2d');
  ctx.filter = 'blur(1.5px)';
  ctx.drawImage(bitmap, 0, 0, mask.width, mask.height);
  return paperBounds(ctx.getImageData(0, 0, mask.width, mask.height).data, mask.width, mask.height);
}

// Project the output rectangle back onto the paper. Bilinear sampling keeps
// decimal points intact even when the two ends have different widths.
function straighten(bitmap, corners) {
  const src = document.createElement('canvas');
  const scale = Math.min(1, 2800 / Math.max(bitmap.width, bitmap.height));
  src.width = Math.round(bitmap.width * scale);
  src.height = Math.round(bitmap.height * scale);
  const ctx = src.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, src.width, src.height);
  const pixels = ctx.getImageData(0, 0, src.width, src.height).data;
  const [a,b,c,d] = corners.map(p => ({ x: p.x * (src.width - 1), y: p.y * (src.height - 1) }));
  const w = Math.max(distance(a,b), distance(c,d));
  const h = Math.max(distance(a,d), distance(b,c));
  const resize = Math.min(2100 / Math.max(w,h), Math.max(1, 860 / w));
  const width = Math.round(w * resize), height = Math.round(h * resize);
  const dx = a.x - b.x + c.x - d.x, dy = a.y - b.y + c.y - d.y;
  const det = (b.x - c.x) * (d.y - c.y) - (b.y - c.y) * (d.x - c.x);
  const g = (dx * (d.y - c.y) - dy * (d.x - c.x)) / det;
  const k = (dy * (b.x - c.x) - dx * (b.y - c.y)) / det;
  const gray = new Uint8Array(src.width * src.height);
  for (let i = 0; i < gray.length; i++) gray[i] = (pixels[i*4] + 2*pixels[i*4+1] + pixels[i*4+2]) / 4;

  const out = document.createElement('canvas');
  out.width = width + 24;
  out.height = height + 24;
  const output = out.getContext('2d');
  output.fillStyle = 'white';
  output.fillRect(0, 0, out.width, out.height);
  const image = output.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const v = (y + .5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + .5) / width;
      const den = 1 + g*u + k*v;
      const sx = (a.x*(1-u-v) + b.x*(1+g)*u + d.x*(1+k)*v) / den;
      const sy = (a.y*(1-u-v) + b.y*(1+g)*u + d.y*(1+k)*v) / den;
      const i = Math.floor(sy) * src.width + Math.floor(sx);
      const fx = sx % 1, fy = sy % 1;
      const top = gray[i]*(1-fx) + gray[i+1]*fx;
      const bottom = gray[i+src.width]*(1-fx) + gray[i+src.width+1]*fx;
      const j = (y*width + x)*4;
      const value = top*(1-fy) + bottom*fy;
      image.data[j] = image.data[j+1] = image.data[j+2] = value;
      image.data[j+3] = 255;
    }
  }
  const shadow = normalizeLighting(image);
  output.putImageData(image, 12, 12);
  if (shadow) {
    // Suppress dark strips from the counter at the sides of the paper.
    const border = Math.round(Math.min(width, height) * .016);
    output.strokeStyle = 'white';
    output.lineWidth = 24 + 2 * border;
    output.strokeRect(0, 0, out.width, out.height);
  }
  return out;
}

// Compare ink to the surrounding paper instead of applying one contrast
// curve to both the shadowed and reflective parts of a thermal slip.
function normalizeLighting({ data, width, height }) {
  const stride = width + 1;
  const sums = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[(y*width+x)*4];
      sums[(y+1)*stride+x+1] = sums[y*stride+x+1] + row;
    }
  }
  // Measure broad shadows away from the cut edges. A fixed threshold can
  // erase the thin thermal print where the paper itself is dark.
  const inset = Math.floor(width / 10);
  let darkRows = 0;
  for (let y = 0; y < height; y++) {
    const start = y * stride + inset;
    const end = (y + 1) * stride - 1 - inset;
    const sum = sums[end + stride] - sums[start + stride] - sums[end] + sums[start];
    if (sum < 115 * (width - 2 * inset)) darkRows++;
  }
  const shadow = darkRows > height * .12;
  const offset = shadow ? 2 : 7;
  const gain = shadow ? 12 : 3;
  const radius = Math.max(12, Math.round(width / 38));
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y-radius), bottom = Math.min(height, y+radius+1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x-radius), right = Math.min(width, x+radius+1);
      const sum = sums[bottom*stride+right] - sums[bottom*stride+left]
        - sums[top*stride+right] + sums[top*stride+left];
      const paper = sum / ((bottom-top) * (right-left));
      const i = (y*width+x)*4;
      data[i] = data[i+1] = data[i+2] = 255 - (paper - data[i] - offset) * gain;
    }
  }
  return shadow;
}

export async function preparePhoto(file, selected) {
  const bitmap = await createImageBitmap(file);
  try {
    const corners = selected || detect(bitmap)?.corners;
    if (!corners || !validCorners(corners)) return {};
    const canvas = straighten(bitmap, corners);
    const jpeg = await new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Try a different photo.')), 'image/jpeg', 0.92));
    return { jpeg, corners };
  } finally {
    bitmap.close();
  }
}
