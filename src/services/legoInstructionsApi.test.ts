import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBaseSetNumber,
  getOfficialLegoInstructionsPageUrl,
  parseLegoInstructionsResponse,
} from './legoInstructionsApi';

test('extractBaseSetNumber and getOfficialLegoInstructionsPageUrl normalize set numbers', () => {
  assert.equal(extractBaseSetNumber('7744-1'), '7744');
  assert.equal(extractBaseSetNumber(' 31058 '), '31058');
  assert.equal(
    getOfficialLegoInstructionsPageUrl('7744-1'),
    'https://www.lego.com/de-de/service/buildinginstructions/7744'
  );
});

test('parseLegoInstructionsResponse prefers V29 core booklets sorted by sequence element 1 first', () => {
  const samplePayload = {
    hits: {
      hits: [
        {
          _source: {
            product_versions: [
              {
                building_instructions: [
                  {
                    id: '222',
                    description: 'BI 3004, 31058 2/3 V39',
                    type: 'product.bi.core',
                    sequence: { element: 2, total: 3 },
                    image: { url: 'https://www.lego.com/cdn/product-assets/product.bi.core.img/222.png' },
                    file: { url: 'https://www.lego.com/cdn/product-assets/product.bi.core.pdf/222.pdf', size: 4000000 },
                  },
                ],
              },
              {
                building_instructions: [
                  {
                    id: 'extra1',
                    description: '31058_X_31058 4th Model',
                    type: 'product.bi.additional.extra',
                    sequence: { element: 1, total: 1 },
                    image: { url: 'https://www.lego.com/cdn/product-assets/product.bi.additional.extra.img/extra.jpg' },
                    file: { url: 'https://www.lego.com/cdn/product-assets/product.bi.additional.extra.pdf/extra.pdf', size: 1200000 },
                  },
                  {
                    id: '112',
                    description: 'BI 3004, 31058 2/3 V29',
                    type: 'product.bi.core',
                    sequence: { element: 2, total: 3 },
                    image: { url: 'https://www.lego.com/cdn/product-assets/product.bi.core.img/112.png' },
                    file: { url: 'https://www.lego.com/cdn/product-assets/product.bi.core.pdf/112.pdf', size: 4600000 },
                  },
                  {
                    id: '111',
                    description: 'BI 3004, 31058 1/3 V29',
                    type: 'product.bi.core',
                    sequence: { element: 1, total: 3 },
                    image: { url: 'https://www.lego.com/cdn/product-assets/product.bi.core.img/111.png' },
                    file: { url: 'https://www.lego.com/cdn/product-assets/product.bi.core.pdf/111.pdf', size: 7200000 },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
  };

  const parsed = parseLegoInstructionsResponse(samplePayload, '31058-1');
  assert.equal(
    parsed.coverImageUrl,
    'https://www.lego.com/cdn/product-assets/product.bi.core.img/111.png'
  );
  assert.equal(parsed.booklets.length, 3);
  assert.equal(parsed.booklets[0].id, '111');
  assert.equal(parsed.booklets[1].id, '112');
  assert.equal(parsed.booklets[2].isExtra, true);
});
