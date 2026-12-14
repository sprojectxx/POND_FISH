const TELUGU_NAMES = {
  'ROHU': 'రోహు',
  'BOCHE': 'బొచ్చె',
  'KORAMENU': 'కొరమీను',
  'KORAMENU DEAD': 'కొరమీను',
  'APPOLLO BONE LESS': 'అపోలో బోన్‌లెస్',
  'BANGDA': 'బంగ్డా (కనగుర్తులు)',
  'TILAPIA WHOLE FISH': 'తిలాపియా',
  'TILAPIA': 'తిలాపియా',
  'NETHILLI SEA FOOD': 'నెత్తిళ్ళు',
  'NETHILLI': 'నెత్తిళ్ళు',
  'VANJARAM': 'వంజరం (సీర్ ఫిష్)',
  'TUNA': 'ట్యూనా',
  'WHITE PALMPHLETE': 'తెల్ల చందమామ (పాంఫ్రెట్)',
  'SEA BASS (PANDUGAPPA)': 'పండుగప్ప (సీ బాస్)',
  'SEA BASS': 'పండుగప్ప',
  'TIGER PRAWNS': 'టైగర్ రొయ్యలు',
  'PRAWNS SMALL/MED/LARGE': 'రొయ్యలు (పచ్చి రొయ్యలు)',
  'BLUE CRABS SEA FOOD': 'పీతలు',
  'BLUE CRABS': 'పీతలు',
  'ICE FISH 1 & 2': 'ఐస్ ఫిష్',
  'ICE FISH': 'ఐస్ ఫిష్',
  'LIVE (D)': 'లైవ్ క్యాచ్ (జీవ చేప)',
  'LAKE KATLA': 'కట్ల',
  'GOLD FISH': 'గోల్డ్ ఫిష్',
  'ICE FISH 2': 'ఐస్ ఫిష్ 2',
  'PRAWNS LARGE': 'పెద్ద రొయ్యలు',
  'PRAWNS MEDIUM': 'మధ్యస్థ రొయ్యలు',
  'PRAWNS SMALL': 'చిన్న రొయ్యలు',
};

export function getFishTeluguName(fish) {
  return fish.teluguName?.trim() || fish.telugu_name?.trim() ||
    TELUGU_NAMES[String(fish.name ?? '').trim().toUpperCase()] || '';
}
