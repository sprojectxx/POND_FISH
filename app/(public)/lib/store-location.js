const address = [
  'Near Ambedkar Statue and Krishna Temple',
  'Penta Reddy Colony, Maruthi Nagar, Boduppal',
  'Hyderabad, Telangana 500092',
];

export const storeLocation = {
  embedUrl: 'https://www.google.com/maps?output=embed&z=16&q=' + encodeURIComponent('PondFish, Penta Reddy Colony, Boduppal, Hyderabad'),
  address,
  phone: '040 4547 9385',
  tel: 'tel:+914045479385',
  listingUrl: 'https://share.google/Ts7L9qSGI9BWyGnVN',
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=' +
    encodeURIComponent('PondFish, Boduppal, Hyderabad') + '&query_place_id=ChIJn3-7vzafyzsRg2dLPQRpf-M',
  directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=' +
    encodeURIComponent(['PondFish', ...address].join(', ')),
};
