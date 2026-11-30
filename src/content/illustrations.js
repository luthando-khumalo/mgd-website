'use strict';
/**
 * Illustrative pictures of the kind of work MDG does (public/img/work).
 * These are AI-generated (Figma AI), not photos of MDG projects or crews. The site marks
 * every one "Illustration", and never uses them for a project. Replace them with real
 * site photos as MDG builds its library: keep the slug, swap the files, update the alt text.
 */
const W = { width: 1280, height: 853, widths: [480, 800, 1280] };

const list = [
  { slug: 'kerb-laying', title: 'Kerb laying', alt: 'Three workers in orange overalls and yellow hard hats setting precast concrete kerbs along a string line on a new road edge, with a wheelbarrow and green hills behind.' },
  { slug: 'layer-works', title: 'Layer works', alt: 'A smooth-drum roller compacting a crushed-stone base layer while a water truck sprays the road ahead, watched by a worker in a high-visibility vest.' },
  { slug: 'stormwater-pipes', title: 'Stormwater pipes', alt: 'An excavator lowering a large precast concrete pipe into a trench, guided by two workers in orange overalls.' },
  { slug: 'stormwater-channel', title: 'Lined stormwater channel', alt: 'A concrete-lined stormwater channel running beside a gravel road after rain, with grass and banana trees on the bank.' },
  { slug: 'block-paving', title: 'Block paving', alt: 'Two workers laying grey interlocking paving blocks in a herringbone pattern on a residential street, with pallets of blocks nearby.' },
  { slug: 'finished-road', title: 'Completed road', alt: 'An aerial view of a newly surfaced two-lane road with fresh white and yellow lines and a concrete side drain, curving through green hills at sunset.' },
  { slug: 'site-meeting', title: 'Site meeting', alt: 'A site engineer and a foreman in high-visibility vests and hard hats studying drawings on the back of a pickup, with road works behind them.' },
  { slug: 'delivery-check', title: 'Delivery check', alt: 'A storeman in a high-visibility vest checking a truckload of precast concrete pipes and kerbs against a clipboard.' },
  { slug: 'aggregate-delivery', title: 'Aggregate delivery', alt: 'A tipper truck unloading crushed stone onto a stockpile beside a front-end loader, while a worker in a high-visibility vest signals the driver.' },
  { slug: 'precast-yard', title: 'Local precast yard', alt: 'Workers stacking freshly made concrete kerbs and blocks on pallets in a small precast yard, with steel moulds and a forklift.' },
  { slug: 'site-office', title: 'Site establishment', alt: 'A container site office with a small deck, hard hats and reflective vests on hooks, a water tank and safety netting, at sunrise.' },
].map((p) => ({ ...W, ...p, dir: 'work', illustrative: true }));

const bySlug = Object.fromEntries(list.map((p) => [p.slug, p]));

module.exports = { list, get: (slug) => bySlug[slug] };
