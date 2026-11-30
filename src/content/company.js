'use strict';
/**
 * Company facts used across the site (header, footer, contact, privacy notice,
 * structured data). Edit here, not in the templates.
 *
 * Optional compliance fields are only shown on the site when filled in.
 * Leave them blank rather than guessing: they are checked by procurement officers.
 */
module.exports = {
  name: 'Makhuluseni Development Group',
  legalName: 'Makhuluseni Development Group (Pty) Ltd',
  shortName: 'MDG',
  registrationNumber: '2020/634102/07',
  registeredYear: 2020,
  address: {
    street: '64 Emolweni Road',
    suburb: 'Kloof',
    postalCode: '3610',
    province: 'KwaZulu-Natal',
    country: 'South Africa',
  },
  email: 'siyandak@makhuluseni.co.za',
  phone: { display: '073 313 0737', tel: '+27733130737' },
  officeHours: '', // e.g. 'Monday to Friday, 07:30 to 16:30'
  region: 'KwaZulu-Natal',

  // Optional: shown in the company details block and supplier pages when set.
  compliance: {
    cidbGrading: '',       // e.g. '5CE PE'
    bbbeeLevel: '',        // e.g. 'Level 1'
    csdNumber: '',         // e.g. 'MAAA0000000'
    vatNumber: '',
  },

  // POPIA: the person responsible for personal information requests.
  informationOfficer: {
    name: '',              // e.g. 'Siyanda K.'
    email: 'siyandak@makhuluseni.co.za',
  },
};
