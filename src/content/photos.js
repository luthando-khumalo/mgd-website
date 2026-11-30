'use strict';
/**
 * Site photos (public/img/site). Processed by tools/photos/process_photos.py:
 * number plates blurred, metadata stripped, responsive WebP sizes.
 * Captions describe the work shown; they don't name a client or project.
 */
module.exports = [
  {
    slug: 'asphalt-paving',
    title: 'Asphalt paving',
    caption: 'A tipper feeds hot asphalt into the paver while the lane stays closed to traffic.',
    alt: 'A tipper truck with its bin raised, feeding asphalt into a paver on a coned-off lane, with the road crew standing on the pavement.',
    width: 960, height: 1280, widths: [480, 800, 960],
    focus: 'focus-paving',
  },
  {
    slug: 'crack-sealing',
    title: 'Crack sealing',
    caption: 'Bitumen sealant poured into cracks keeps water out of the layers below the surface.',
    alt: 'A crew member in orange overalls pouring black bitumen sealant along a crack in an asphalt road, next to a works truck and trailer.',
    width: 960, height: 1280, widths: [480, 800, 960],
    focus: 'focus-sealing',
  },
  {
    slug: 'gabion-wall',
    title: 'Gabion retaining wall',
    caption: 'Stone-filled wire baskets placed in courses to hold back a cut slope.',
    alt: 'A gabion retaining wall of stone-filled wire mesh baskets built in courses against a cut earth slope, with timber battens on the top course.',
    width: 1280, height: 960, widths: [480, 800, 1280],
    focus: 'focus-gabion',
  },
];
