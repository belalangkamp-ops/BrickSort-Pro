import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanSupabaseKey,
  isSafeHttpUrl,
  isValidSupabaseUrl,
  mapAuthErrorToGerman,
  normalizeSupabaseUrl,
  serializeBrickSortAppData,
  stripPrivateSettings,
  summarizeAppData,
  toUsernameLower,
  validateCloudAppData,
  validateEmail,
  validatePassword,
  validateUsername,
} from './accountLogic.ts';
import type { AppSettings, Profile, UserSet } from '../types/bricks.ts';

test('validateUsername enforces length, trimming, allowed characters, and case folding', () => {
  assert.equal(validateUsername('  Max_01  ').valid, true);
  assert.equal(validateUsername('  Max_01  ').normalized, 'Max_01');
  assert.equal(toUsernameLower('  Max_01  '), 'max_01');

  assert.equal(validateUsername('ab').valid, false);
  assert.equal(validateUsername('a'.repeat(25)).valid, false);
  assert.equal(validateUsername('Max Muster').valid, false);
  assert.equal(validateUsername('Max<script>').valid, false);
  assert.equal(validateUsername('Bär.99-X').valid, true);
});

test('validateEmail and validatePassword reject invalid inputs', () => {
  assert.equal(validateEmail(' Max@Example.COM ').valid, true);
  assert.equal(validateEmail(' Max@Example.COM ').normalized, 'max@example.com');
  assert.equal(validateEmail('kein-at-zeichen').valid, false);
  assert.equal(validatePassword('12345').valid, false);
  assert.equal(validatePassword('123456').valid, true);
});

test('normalizeSupabaseUrl strips /rest/v1, /auth/v1, /storage/v1, quotes, slashes, and query strings', () => {
  assert.equal(
    normalizeSupabaseUrl('https://oacxtgikzmuqvakdvsoo.supabase.co/rest/v1'),
    'https://oacxtgikzmuqvakdvsoo.supabase.co'
  );
  assert.equal(
    normalizeSupabaseUrl('https://oacxtgikzmuqvakdvsoo.supabase.co/rest/v1/'),
    'https://oacxtgikzmuqvakdvsoo.supabase.co'
  );
  assert.equal(
    normalizeSupabaseUrl('https://oacxtgikzmuqvakdvsoo.supabase.co/auth/v1/'),
    'https://oacxtgikzmuqvakdvsoo.supabase.co'
  );
  assert.equal(
    normalizeSupabaseUrl('https://oacxtgikzmuqvakdvsoo.supabase.co/storage/v1'),
    'https://oacxtgikzmuqvakdvsoo.supabase.co'
  );
  assert.equal(
    normalizeSupabaseUrl('  "https://oacxtgikzmuqvakdvsoo.supabase.co/functions/v1/?apikey=abc#frag"  '),
    'https://oacxtgikzmuqvakdvsoo.supabase.co'
  );
  assert.equal(
    normalizeSupabaseUrl('https://proxy.example.com/supabase/rest/v1/'),
    'https://proxy.example.com/supabase'
  );
  assert.equal(
    cleanSupabaseKey('  "sb_publishable_1234567890"  '),
    'sb_publishable_1234567890'
  );

  assert.equal(isValidSupabaseUrl('https://abcdef.supabase.co'), true);
  assert.equal(isValidSupabaseUrl('https://abcdef.supabase.co/rest/v1'), true);
  assert.equal(isValidSupabaseUrl('http://localhost:54321'), true);
  assert.equal(isValidSupabaseUrl('http://evil.example.com'), false);
  assert.equal(isValidSupabaseUrl('javascript:alert(1)'), false);

  assert.equal(isSafeHttpUrl('https://cdn.rebrickable.com/media/1.jpg'), 'https://cdn.rebrickable.com/media/1.jpg');
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(isSafeHttpUrl('data:text/html,<script>'), null);
});

test('serializeBrickSortAppData strips customRebrickableKey and validates safely on restore', () => {
  const settings: AppSettings = {
    customRebrickableKey: 'TOP_SECRET_LOCAL_KEY',
    useCorsProxyFallback: true,
    soundEnabled: true,
    speechEnabled: false,
    includeSpares: true,
    motionThreshold: 2.1,
    objectThreshold: 4.8,
    theme: 'dark',
  };

  const stripped = stripPrivateSettings(settings);
  assert.equal('customRebrickableKey' in stripped, false);

  const profiles: Profile[] = [
    { id: 'prof-1', name: 'Max', createdAt: 1000, updatedAt: 2000 },
  ];
  const sets: UserSet[] = [
    {
      id: 'set-1',
      profileId: 'prof-1',
      set_num: '7744-1',
      name: 'Polizeistation',
      year: 2008,
      num_parts: 953,
      set_img_url: 'https://cdn.example.com/7744.jpg',
      manual_cover_url: 'javascript:alert(1)',
      building_instructions: [
        {
          id: 'bi-1',
          description: 'Heft 1',
          imageUrl: null,
          pdfUrl: 'https://lego.com/manual.pdf',
          sequenceElement: 1,
          sequenceTotal: 2,
        },
        {
          id: 'bi-evil',
          description: 'Evil',
          imageUrl: null,
          pdfUrl: 'javascript:evil()',
          sequenceElement: 2,
          sequenceTotal: 2,
        },
      ],
      priority: 1,
      active: true,
      addedAt: 1234,
      parts: [
        {
          key: '3001__4__0',
          part_num: '3001',
          name: 'Brick 2 x 4',
          part_img_url: 'https://cdn.example.com/3001.png',
          color_id: 4,
          color_name: 'Red',
          color_rgb: 'C91A09',
          needed_qty: 5,
          found_qty: 3,
          element_id: '300121',
          is_spare: false,
        },
      ],
    },
  ];

  const serialized = serializeBrickSortAppData({
    profiles,
    activeProfileId: 'prof-1',
    allSets: sets,
    settings,
  });

  assert.equal(serialized.appName, 'BrickSort Pro');
  assert.equal(serialized.sets[0].manual_cover_url, null);
  assert.equal(serialized.sets[0].building_instructions?.length, 1);
  assert.equal(JSON.stringify(serialized).includes('TOP_SECRET_LOCAL_KEY'), false);

  const restored = validateCloudAppData(JSON.parse(JSON.stringify(serialized)));
  assert.ok(restored);
  assert.equal(restored.profiles[0].name, 'Max');
  assert.equal(restored.sets[0].parts[0].found_qty, 3);
  assert.equal(restored.settings.includeSpares, true);
  assert.deepEqual(summarizeAppData(restored), { setCount: 1, partsFound: 3 });

  assert.equal(validateCloudAppData({ invalid: true }), null);
});

test('mapAuthErrorToGerman produces localized user-friendly errors', () => {
  assert.match(mapAuthErrorToGerman('Invalid login credentials'), /falsch/i);
  assert.match(mapAuthErrorToGerman('Email not confirmed'), /bestätige/i);
  assert.match(mapAuthErrorToGerman('duplicate key value violates unique constraint profiles_username_lower_unique_idx'), /bereits vergeben/i);
});
