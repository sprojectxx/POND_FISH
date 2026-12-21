import StockDelivery from '@/components/ui/StockDelivery';

export default function StockPage({ searchParams }) {
  return <StockDelivery role="admin" removal={searchParams.mode === 'remove'} />;
}
