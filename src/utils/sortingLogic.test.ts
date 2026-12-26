import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySetPartAdjustments,
  calculateGlobalStats,
  calculateSetStats,
  computeFrameDifference,
  evaluateScannerTrigger,
  generateBrickLinkXml,
  generateMissingPartsCsv,
  matchBrickognizeItems,
  normalizeSetNumber,
  partitionAndSortParts,
  reorderSetPriorities,
  validateProfileBackupJson,
} from './sortingLogic';
import type { SetPartProgress, UserSet } from '../types/bricks';

function makePart(overrides: Partial<SetPartProgress> = {}): SetPartProgress {
  return {
    key: '3001__4__0',
    part_num: '3001',
    name: 'Brick 2 x 4',
    part_img_url: null,
    color_id: 4,
    color_name: 'Red',
    color_rgb: 'C91A09',
    needed_qty: 4,
    found_qty: 1,
    element_id: '300121',
    is_spare: false,
    ...overrides,
  };
}

function makeSet(overrides: Partial<UserSet> = {}): UserSet {
  return {
    id: 'set-1',
    profileId: 'prof-1',
    set_num: '7744-1',
    name: 'Police Headquarters',
    year: 2008,
    num_parts: 953,
    set_img_url: null,
    priority: 1,
    active: true,
    addedAt: 1000,
    parts: [makePart()],
    ...overrides,
  };
}

test('normalizeSetNumber appends -1 when hyphen is missing', () => {
  assert.equal(normalizeSetNumber('7744'), '7744-1');
  assert.equal(normalizeSetNumber(' 10295 '), '10295-1');
  assert.equal(normalizeSetNumber('7744-1'), '7744-1');
  assert.equal(normalizeSetNumber('colmar-2'), 'COLMAR-2');
  assert.equal(normalizeSetNumber('   '), '');
});

test('partitionAndSortParts always keeps missing parts above complete parts', () => {
  const parts: SetPartProgress[] = [
    makePart({ key: 'a', part_num: '3001', name: 'Alpha Complete', needed_qty: 2, found_qty: 2 }),
    makePart({ key: 'b', part_num: '3002', name: 'Beta Missing', needed_qty: 5, found_qty: 1 }),
    makePart({ key: 'c', part_num: '3003', name: 'Gamma Missing', needed_qty: 3, found_qty: 2 }),
    makePart({ key: 'd', part_num: '3004', name: 'Delta Spare', needed_qty: 1, found_qty: 0, is_spare: true }),
  ];

  const { missing, complete } = partitionAndSortParts(parts, 'all', '', false);
  assert.equal(missing.length, 2);
  assert.equal(missing[0].part_num, '3002'); // larger gap (4) first
  assert.equal(missing[1].part_num, '3003');
  assert.equal(complete.length, 1);
  assert.equal(complete[0].part_num, '3001');

  const withSpares = partitionAndSortParts(parts, 'all', '', true);
  assert.equal(withSpares.missing.length, 3);
});

test('partitionAndSortParts found filter shows partially found and complete parts, excluding 0-found parts', () => {
  const parts: SetPartProgress[] = [
    makePart({ key: 'zero', part_num: '3001', name: 'Zero Found', needed_qty: 8, found_qty: 0 }),
    makePart({ key: 'partial', part_num: '3002', name: 'Standard Brick Partial', needed_qty: 8, found_qty: 4 }),
    makePart({ key: 'done', part_num: '3003', name: 'Done Brick', needed_qty: 2, found_qty: 2 }),
  ];

  const foundRes = partitionAndSortParts(parts, 'found', '', false);
  assert.equal(foundRes.missing.length, 0);
  assert.equal(foundRes.partialFound.length, 1);
  assert.equal(foundRes.partialFound[0].part_num, '3002');
  assert.equal(foundRes.partialFound[0].found_qty, 4);
  assert.equal(foundRes.complete.length, 1);
  assert.equal(foundRes.complete[0].part_num, '3003');

  const completeOnly = partitionAndSortParts(parts, 'complete', '', false);
  assert.equal(completeOnly.partialFound.length, 0);
  assert.equal(completeOnly.complete.length, 1);
  assert.equal(completeOnly.complete[0].part_num, '3003');
});

test('calculateSetStats and calculateGlobalStats ignore spares by default and inactive sets', () => {
  const set1 = makeSet({
    id: 's1',
    priority: 1,
    active: true,
    parts: [
      makePart({ key: '1', needed_qty: 10, found_qty: 4 }),
      makePart({ key: '2', needed_qty: 2, found_qty: 2 }),
      makePart({ key: 'sp', needed_qty: 1, found_qty: 0, is_spare: true }),
    ],
  });
  const set2 = makeSet({
    id: 's2',
    priority: 2,
    active: true,
    parts: [makePart({ key: '3', needed_qty: 8, found_qty: 8 })],
  });
  const set3Inactive = makeSet({
    id: 's3',
    priority: 3,
    active: false,
    parts: [makePart({ key: '4', needed_qty: 100, found_qty: 0 })],
  });

  const s1Stats = calculateSetStats(set1.parts, false);
  assert.equal(s1Stats.needed, 12);
  assert.equal(s1Stats.found, 6);
  assert.equal(s1Stats.remaining, 6);
  assert.equal(s1Stats.percentage, 50);
  assert.equal(s1Stats.isComplete, false);

  const global = calculateGlobalStats([set1, set2, set3Inactive], false);
  assert.equal(global.totalNeeded, 20);
  assert.equal(global.totalFound, 14);
  assert.equal(global.totalRemaining, 6);
  assert.equal(global.completedSets, 1);
  assert.equal(global.totalSets, 2);
});

test('matchBrickognizeItems prioritizes lower priority number and open parts across colors', () => {
  const setLowPrio = makeSet({
    id: 's2',
    set_num: '31120-1',
    name: 'Medieval Castle',
    priority: 2,
    parts: [
      makePart({ key: '3001__1__0', part_num: '3001', color_id: 1, color_name: 'Blue', needed_qty: 2, found_qty: 0 }),
    ],
  });
  const setHighPrio = makeSet({
    id: 's1',
    set_num: '7744-1',
    name: 'Police HQ',
    priority: 1,
    parts: [
      makePart({ key: '3001__4__0', part_num: '3001', color_id: 4, color_name: 'Red', needed_qty: 3, found_qty: 1 }),
      makePart({ key: '3001__11__0', part_num: '3001', color_id: 11, color_name: 'Black', needed_qty: 2, found_qty: 2 }), // already complete!
    ],
  });

  const res = matchBrickognizeItems(
    [
      { id: '9999', name: 'Unknown', img_url: null, score: 0.9 },
      { id: '3001', name: 'Brick 2 x 4', img_url: null, score: 0.85 },
    ],
    [setLowPrio, setHighPrio]
  );

  assert.equal(res.activeDesignId, '3001');
  assert.equal(res.candidates.length, 2);
  assert.equal(res.candidates[0].set_num, '7744-1');
  assert.equal(res.candidates[0].part.color_name, 'Red');
  assert.equal(res.candidates[1].set_num, '31120-1');
});

test('matchBrickognizeItems guesses closest matching color first while preserving set priority on tie', () => {
  const setPrio1 = makeSet({
    id: 's1',
    set_num: '7744-1',
    name: 'Police HQ',
    priority: 1,
    parts: [
      makePart({
        key: '3001__15__0',
        part_num: '3001',
        color_id: 15,
        color_name: 'White',
        color_rgb: 'FFFFFF',
        needed_qty: 6,
        found_qty: 1,
      }),
      makePart({
        key: '3001__1__0',
        part_num: '3001',
        color_id: 1,
        color_name: 'Blue',
        color_rgb: '0055BF',
        needed_qty: 6,
        found_qty: 2,
      }),
      makePart({
        key: '3001__4__0',
        part_num: '3001',
        color_id: 4,
        color_name: 'Red',
        color_rgb: 'C91A09',
        needed_qty: 8,
        found_qty: 3,
      }),
    ],
  });
  const setPrio2 = makeSet({
    id: 's2',
    set_num: '31120-1',
    name: 'Medieval Castle',
    priority: 2,
    parts: [
      makePart({
        key: '3001__1__0',
        part_num: '3001',
        color_id: 1,
        color_name: 'Blue',
        color_rgb: '0055BF',
        needed_qty: 4,
        found_qty: 0,
      }),
    ],
  });

  // Scanned brick is Blue -> should pick Blue (Haufen #1 first, then Haufen #2 Blue), not White!
  const blueGuess = matchBrickognizeItems(
    [{ id: '3001', name: 'Brick 2 x 4', img_url: null, score: 0.92 }],
    [setPrio1, setPrio2],
    false,
    undefined,
    { r: 14, g: 90, b: 185 }
  );

  assert.equal(blueGuess.candidates[0].part.color_name, 'Blue');
  assert.equal(blueGuess.candidates[0].set_priority, 1);
  assert.equal(blueGuess.candidates[1].part.color_name, 'Blue');
  assert.equal(blueGuess.candidates[1].set_priority, 2);

  // Scanned brick is Red -> should pick Red even though White and Blue appeared earlier in parts array
  const redGuess = matchBrickognizeItems(
    [{ id: '3001', name: 'Brick 2 x 4', img_url: null, score: 0.92 }],
    [setPrio1, setPrio2],
    false,
    undefined,
    { r: 192, g: 30, b: 20 }
  );
  assert.equal(redGuess.candidates[0].part.color_name, 'Red');
});

test('matchBrickognizeItems with includeCompleted excludes completed colors from guessing but keeps them selectable at the end', () => {
  const set = makeSet({
    id: 's1',
    set_num: '7744-1',
    name: 'Police HQ',
    priority: 1,
    parts: [
      makePart({
        key: '3001__71__0',
        part_num: '3001',
        color_id: 71,
        color_name: 'Light Bluish Gray',
        color_rgb: 'A0A5A9',
        needed_qty: 2,
        found_qty: 2, // complete!
      }),
      makePart({
        key: '3001__4__0',
        part_num: '3001',
        color_id: 4,
        color_name: 'Red',
        color_rgb: 'C91A09',
        needed_qty: 2,
        found_qty: 0,
      }),
      makePart({
        key: '3001__2__0',
        part_num: '3001',
        color_id: 2,
        color_name: 'Green',
        color_rgb: '237841',
        needed_qty: 2,
        found_qty: 0,
      }),
    ],
  });

  // Camera mistakenly detects exact Gray — Gray must NOT be guessed at index 0,
  // but must still remain selectable at the end with remaining_qty === 0.
  const res = matchBrickognizeItems(
    [{ id: '3001', name: 'Brick 2 x 4', img_url: null, score: 0.95 }],
    [set],
    false,
    undefined,
    { r: 160, g: 165, b: 169 },
    { includeCompleted: true }
  );

  assert.equal(res.candidates.length, 3);
  assert.notEqual(res.candidates[0].part.color_name, 'Light Bluish Gray');
  assert.ok(res.candidates[0].remaining_qty > 0);
  assert.ok(res.candidates[1].remaining_qty > 0);
  assert.equal(res.candidates[2].part.color_name, 'Light Bluish Gray');
  assert.equal(res.candidates[2].remaining_qty, 0);

  // When top item #1 only has completed parts and top item #2 has open parts,
  // prefer top item #2 automatically.
  const set2 = makeSet({
    id: 's2',
    set_num: '31120-1',
    priority: 2,
    parts: [
      makePart({
        key: '3002__4__0',
        part_num: '3002',
        color_id: 4,
        color_name: 'Red',
        color_rgb: 'C91A09',
        needed_qty: 1,
        found_qty: 1, // complete
      }),
      makePart({
        key: '3003__1__0',
        part_num: '3003',
        color_id: 1,
        color_name: 'Blue',
        color_rgb: '0055BF',
        needed_qty: 2,
        found_qty: 0, // open
      }),
    ],
  });
  const preferOpen = matchBrickognizeItems(
    [
      { id: '3002', name: 'Brick 2 x 3', img_url: null, score: 0.9 },
      { id: '3003', name: 'Brick 2 x 2', img_url: null, score: 0.8 },
    ],
    [set2],
    false,
    undefined,
    null,
    { includeCompleted: true }
  );
  assert.equal(preferOpen.activeDesignId, '3003');
  assert.equal(preferOpen.candidates[0].remaining_qty, 2);

  // When ALL colors of the recognized part are complete, return them with remaining_qty === 0
  // so surplus screen still shows every completed color marked red.
  const allComplete = matchBrickognizeItems(
    [{ id: '3002', name: 'Brick 2 x 3', img_url: null, score: 0.9 }],
    [set2],
    false,
    undefined,
    null,
    { includeCompleted: true }
  );
  assert.equal(allComplete.activeDesignId, '3002');
  assert.equal(allComplete.candidates.length, 1);
  assert.equal(allComplete.candidates[0].remaining_qty, 0);
});

test('reorderSetPriorities updates priorities cleanly', () => {
  const sets = [
    makeSet({ id: 'a', priority: 1 }),
    makeSet({ id: 'b', priority: 2 }),
    makeSet({ id: 'c', priority: 3 }),
  ];

  const movedUp = reorderSetPriorities(sets, 'c', 'up');
  assert.deepEqual(
    movedUp.map((s) => [s.id, s.priority]),
    [
      ['a', 1],
      ['c', 2],
      ['b', 3],
    ]
  );
});

test('CSV and BrickLink XML exports contain only missing parts and valid formats', () => {
  const set = makeSet({
    parts: [
      makePart({ key: 'm1', part_num: '3001', name: 'Brick 2 x 4', needed_qty: 5, found_qty: 2, element_id: '300121' }),
      makePart({ key: 'c1', part_num: '3003', name: 'Brick 2 x 2', needed_qty: 2, found_qty: 2, element_id: '300321' }),
    ],
  });

  const csv = generateMissingPartsCsv(set, false);
  assert.ok(csv.includes('300121'));
  assert.ok(csv.includes(',3,Nein'));
  assert.ok(!csv.includes('300321'));

  const xml = generateBrickLinkXml(set, false);
  assert.ok(xml.includes('<ITEMID>3001</ITEMID>'));
  assert.ok(xml.includes('<MINQTY>3</MINQTY>'));
  assert.ok(!xml.includes('3003'));
});

test('two-stage motion + background subtraction trigger logic works deterministically', () => {
  const bg = new Uint8ClampedArray(64).fill(120);
  const same = new Uint8ClampedArray(64).fill(120);
  const brick = new Uint8ClampedArray(64).fill(200);

  assert.equal(computeFrameDifference(bg, same), 0);
  assert.ok(computeFrameDifference(bg, brick) > 20);

  // Hand moving -> motion state, no trigger
  assert.deepEqual(
    evaluateScannerTrigger({
      motionDiff: 5.0,
      objectDiff: 12.0,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      isLocked: false,
      hasBackground: true,
    }),
    { state: 'motion', shouldTrigger: false }
  );

  // Hand gone AND brick on table -> trigger!
  assert.deepEqual(
    evaluateScannerTrigger({
      motionDiff: 0.4,
      objectDiff: 12.0,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      isLocked: false,
      hasBackground: true,
    }),
    { state: 'trigger', shouldTrigger: true }
  );

  // Locked awaiting user accept/retry -> no trigger
  assert.deepEqual(
    evaluateScannerTrigger({
      motionDiff: 0.2,
      objectDiff: 12.0,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      isLocked: true,
      hasBackground: true,
    }),
    { state: 'ready', shouldTrigger: false }
  );
});

test('validateProfileBackupJson validates and normalizes imported JSON', () => {
  const valid = validateProfileBackupJson({
    version: 1,
    exportedAt: '2026-12-16T00:00:00Z',
    profile: { name: 'Kinderzimmer-Kiste' },
    sets: [
      {
        set_num: '7744-1',
        name: 'Police HQ',
        year: 2008,
        num_parts: 4,
        priority: 1,
        active: true,
        parts: [
          {
            part_num: '3001',
            name: 'Brick 2 x 4',
            color_id: 4,
            color_name: 'Red',
            color_rgb: 'C91A09',
            needed_qty: 4,
            found_qty: 9, // clamped to needed_qty
            is_spare: false,
          },
        ],
      },
    ],
  });

  assert.equal(valid.profile.name, 'Kinderzimmer-Kiste');
  assert.equal(valid.sets[0].parts[0].found_qty, 4);

  assert.throws(() => validateProfileBackupJson({ invalid: true }));
});

test('applySetPartAdjustments atomically handles same-set and cross-set reassignments with clamping', () => {
  const set1 = makeSet({
    id: 's1',
    set_num: '7744-1',
    parts: [
      makePart({ key: '3001__1__0', part_num: '3001', color_id: 1, color_name: 'Blue', needed_qty: 2, found_qty: 2 }),
      makePart({ key: '3001__15__0', part_num: '3001', color_id: 15, color_name: 'White', needed_qty: 3, found_qty: 0 }),
    ],
  });
  const set2 = makeSet({
    id: 's2',
    set_num: '31120-1',
    priority: 2,
    parts: [
      makePart({ key: '3001__4__0', part_num: '3001', color_id: 4, color_name: 'Red', needed_qty: 2, found_qty: 1 }),
    ],
  });

  // Same-set reassignment: -1 Blue, +1 White inside s1
  const sameSetRes = applySetPartAdjustments([set1, set2], [
    { setId: 's1', partKey: '3001__1__0', delta: -1 },
    { setId: 's1', partKey: '3001__15__0', delta: 1 },
  ]);
  assert.equal(sameSetRes.touchedSets.length, 1);
  assert.equal(sameSetRes.touchedSets[0].id, 's1');
  assert.equal(sameSetRes.updatedSets[0].parts[0].found_qty, 1);
  assert.equal(sameSetRes.updatedSets[0].parts[1].found_qty, 1);
  assert.equal(sameSetRes.updatedSets[1].parts[0].found_qty, 1);

  // Cross-set reassignment: -1 from s1 White (down to 0, extra -1 clamped), +1 to s2 Red
  const crossSetRes = applySetPartAdjustments(sameSetRes.updatedSets, [
    { setId: 's1', partKey: '3001__15__0', delta: -5 },
    { setId: 's2', partKey: '3001__4__0', delta: 1 },
  ]);
  assert.equal(crossSetRes.touchedSets.length, 2);
  assert.equal(crossSetRes.updatedSets[0].parts[1].found_qty, 0);
  assert.equal(crossSetRes.updatedSets[1].parts[0].found_qty, 2);
});
