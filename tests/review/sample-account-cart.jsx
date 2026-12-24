'use client';
import { useRouter } from 'next/navigation';
import HeaderCart from '@/app/(public)/components/HeaderCart';
const noop = () => {};
// Only adapts the site's real editable drawer to the sample layout.
export default function SampleAccountCart() {
  const router = useRouter();
  return <HeaderCart onOpen={noop} onReview={() => router.push('/checkout')} />;
}
