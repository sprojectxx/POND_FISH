'use client';

import { usePublicFish } from './usePublicFish';
import FishAvailability from './FishAvailability';
import OfferTiles from './OfferTiles';

export default function HomeCatalogue({ initialFish, failed = false }) {
  const catalogue = usePublicFish({ initialFish, failed, serverLoaded: true });
  return (
    <>
      <OfferTiles {...catalogue} />
      <FishAvailability {...catalogue} />
    </>
  );
}
