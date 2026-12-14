const address = [
  'Near Ambedkar Statue and Krishna Temple',
  'Penta Reddy Colony, Maruthi Nagar, Boduppal',
  'Hyderabad, Telangana 500092',
];

export const storeLocation = {
  address,
  phone: '040 4547 9385',
  tel: 'tel:+914045479385',
  listingUrl: 'https://share.google/Ts7L9qSGI9BWyGnVN',
  directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=' +
    encodeURIComponent(['PondFish', ...address].join(', ')),
};
