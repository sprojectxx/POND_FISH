import { getPublicCatalogue } from '@/lib/engines/catalogue';
import Hero from './components/Hero';
import HomeCatalogue from './components/HomeCatalogue';
import SubscriptionSection from './components/SubscriptionSection';
import TruckStatus from './components/TruckStatus';
import About from './components/About';
import MobileApp from './components/MobileApp';
import HowItWorks from './components/HowItWorks';

export const dynamic = 'force-dynamic';

async function loadCatalogue() {
  try {
    const fish = await getPublicCatalogue();
    return <HomeCatalogue initialFish={fish} />;
  } catch {
    return <HomeCatalogue failed />;
  }
}

export default async function PublicHomePage() {
  // Render the actual offer count in the first HTML; guessing its height shifts the catalogue.
  const catalogue = await loadCatalogue();
  return (
    <>
      <Hero />
      {catalogue}
      <SubscriptionSection />
      <TruckStatus />
      <About />
      <MobileApp />
      <HowItWorks />
    </>
  );
}
