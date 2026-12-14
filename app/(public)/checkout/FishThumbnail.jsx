'use client';

import { useState } from 'react';
import { FishIcon } from '../components/Icons';
import styles from './checkout.module.css';

export default function FishThumbnail({ imageUrl }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={styles.thumbnail} aria-hidden="true">
      {imageUrl && !failed ? <img src={imageUrl} alt="" onError={() => setFailed(true)} /> : <FishIcon size={25} />}
    </span>
  );
}
