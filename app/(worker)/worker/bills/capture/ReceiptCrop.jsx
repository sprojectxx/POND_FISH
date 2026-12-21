import { useEffect, useRef, useState } from 'react';
import { validCorners } from './photo';
import styles from './ReceiptCrop.module.css';

const initialCorners = [{ x: .1, y: .1 }, { x: .9, y: .1 }, { x: .9, y: .9 }, { x: .1, y: .9 }];
const labels = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const clamp = value => Math.max(0, Math.min(1, value));

export default function ReceiptCrop({ image, corners, onRead }) {
  const [points, setPoints] = useState(corners || initialCorners);
  const frame = useRef(null);
  const [source, setSource] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(image);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  function move(index, x, y) {
    setPoints(current => current.map((point, i) => i === index ? { x: clamp(x), y: clamp(y) } : point));
  }

  function drag(event, index) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = frame.current.getBoundingClientRect();
    move(index, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  }

  function nudge(event, index) {
    const step = event.shiftKey ? .03 : .005;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta) return;
    event.preventDefault();
    move(index, points[index].x + delta[0], points[index].y + delta[1]);
  }

  const valid = validCorners(points);
  return <div className={styles.editor}>
    <strong>{corners ? 'Adjust receipt edges' : 'Check the receipt edges before scanning'}</strong>
    <p>Drag the four handles to the paper corners or use the arrow keys. Retake if glare covers the print.</p>
    <div className={styles.frame} ref={frame}>
      {source && <img src={source} alt="Original receipt" draggable={false} />}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={points.map(p => [p.x*100, p.y*100].join(',')).join(' ')}
          stroke={valid ? '#25edcd' : '#ff804c'} fill="#00bdad18" strokeWidth="3" vectorEffect="non-scaling-stroke" />
      </svg>
      {points.map((point, i) => <button type="button" key={i} aria-label={labels[i] + ' corner'}
        style={{ left: point.x*100 + '%', top: point.y*100 + '%' }}
        onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={event => drag(event, i)} onKeyDown={event => nudge(event, i)} />)}
    </div>
    {!valid && <p role="alert">Keep the corners apart and the edges uncrossed.</p>}
    <button type="button" disabled={!valid} onClick={() => onRead(points)}>Read cropped receipt</button>
  </div>;
}
