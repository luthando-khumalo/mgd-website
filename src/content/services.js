'use strict';
/**
 * Service lines. Each entry renders a row on /services and a page at /services/:slug.
 * Copy is written for municipal officials, developers and site managers:
 * plain, specific, no sales language.
 */
module.exports = [
  {
    slug: 'roads-and-civil-works',
    pictures: ['stormwater-pipes', 'block-paving', 'stormwater-channel'],
    photo: 'kerb-laying',
    icon: 'road',
    name: 'Roads and civil works',
    summary: 'Access roads, resurfacing, stormwater, earthworks and retaining walls, built to municipal specification.',
    metaDescription: 'Road construction, resurfacing, stormwater and earthworks in KwaZulu-Natal for municipalities and private developers.',
    intro: 'We build and upgrade the roads people use every day, from a single residential access road to the internal road network of a new estate. Work is set out, built and tested against the contract specification, and every layer is documented before the next one goes down.',
    included: [
      ['New access and estate roads', 'Setting out, earthworks, layer works and surfacing for new roads.'],
      ['Resurfacing and rehabilitation', 'Crack sealing, repairing failed sections, and resurfacing roads that have reached the end of their service life.'],
      ['Stormwater', 'Kerbs, channels, inlets and pipe drainage that take water off the road before it does damage.'],
      ['Earthworks', 'Cut, fill and compaction for road beds, platforms and access.'],
      ['Retaining walls', 'Gabion walls that hold back cut slopes and protect them from erosion.'],
    ],
    showPhotos: true,
    audience: ['Municipal roads and stormwater departments', 'Private developers and estate managers', 'Main contractors who need a civil works partner'],
    showCrossSection: true,
  },
  {
    slug: 'procurement-and-contracts',
    pictures: ['site-meeting', 'precast-yard'],
    photo: 'delivery-check',
    icon: 'document',
    name: 'Procurement and contract administration',
    summary: 'Tender preparation, supplier sourcing and contract administration through to close-out.',
    metaDescription: 'Tender preparation, supplier sourcing and contract administration for construction projects in KwaZulu-Natal.',
    intro: 'A project is only as sound as the paperwork behind it. We prepare tender submissions, source and appoint suppliers, and keep the contract file complete from award to close-out, so the client has one point of accountability for the build and the administration.',
    included: [
      ['Tender preparation', 'Compiling returnable documents, pricing schedules and compliance certificates for submission.'],
      ['Supplier sourcing', 'Requesting and comparing quotations from vetted suppliers in our pool.'],
      ['Contract administration', 'Orders, variations, payment certificates and correspondence, filed and traceable.'],
      ['Close-out', 'Final accounts, completion certificates and the hand-over file.'],
    ],
    audience: ['Municipalities and public entities', 'Developers who need procurement handled end to end', 'Project managers running multi-vendor programmes'],
  },
  {
    slug: 'supplier-development',
    pictures: ['delivery-check', 'block-paving'],
    photo: 'precast-yard',
    icon: 'people',
    name: 'Supplier development',
    summary: 'Bringing local subcontractors and suppliers into our vendor pool and helping them stay compliant.',
    metaDescription: 'How MDG onboards and develops local subcontractors and suppliers in KwaZulu-Natal.',
    intro: 'Most of the value on a road contract is spent with suppliers and subcontractors. We onboard local businesses into our vendor pool, explain what compliance and capacity a contract needs, and give feedback after evaluation so suppliers know what to improve.',
    included: [
      ['Onboarding', 'A clear list of the documents we need and how we evaluate them.'],
      ['Compliance guidance', 'Help understanding registration, tax and procurement requirements before a contract cycle.'],
      ['Feedback after evaluation', 'Suppliers who are not appointed hear why, so the next submission is stronger.'],
      ['Quarterly pool review', 'The vendor pool is reviewed every quarter, so new suppliers are not waiting a year.'],
    ],
    audience: ['Local material suppliers', 'Plant hire businesses', 'Specialist subcontractors'],
    cta: { label: 'Register as a supplier', href: '/suppliers/register' },
  },
  {
    slug: 'site-and-materials-logistics',
    pictures: ['site-office', 'delivery-check'],
    photo: 'aggregate-delivery',
    icon: 'truck',
    name: 'Site and materials logistics',
    summary: 'Materials scheduling and plant hire coordination, kept in step with the build programme.',
    metaDescription: 'Materials scheduling and plant hire coordination for road and civil construction sites in KwaZulu-Natal.',
    intro: 'Idle plant and late deliveries are where civil projects lose time and money. We schedule materials and plant against the build programme, so what the site needs arrives when it is needed and nothing sits waiting.',
    included: [
      ['Materials scheduling', 'Ordering and delivery dates set from the programme, not from guesswork.'],
      ['Plant hire coordination', 'Booking and sequencing plant so each machine is on site for the work it is needed for.'],
      ['Site establishment', 'Setting up site offices, storage and access before construction starts.'],
      ['Delivery records', 'Delivery notes checked and filed against orders, ready for payment certificates.'],
    ],
    audience: ['Our own construction contracts', 'Clients who need logistics managed on their behalf'],
  },
];
