const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { fixture } = require('./update-ui-regression.cjs');
const flush = () => new Promise(resolve => setImmediate(resolve));

function selection(root, storage) {
  const file = path.join(root, 'src/lib/dhikrSelection.ts');
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, console: { warn() {} },
    require: () => ({ __esModule: true, default: storage }) }, { filename: file });
  return module.exports;
}

module.exports = async function verifyRelease(root) {
  let finishRead, reads = 0;
  const writes = [];
  const state = new Map();
  const api = selection(root, {
    getItem: () => { reads++; return new Promise(resolve => { finishRead = resolve; }); },
    setItem: (key, value) => new Promise(resolve => { writes.push({ value, finish() { state.set(key, value); resolve(); } }); }),
    removeItem: async key => { state.delete(key); },
  });
  const reading = api.getSelectedDhikrId();
  const first = api.setSelectedDhikrId(2);
  const second = api.setSelectedDhikrId(3);
  await flush();
  assert.equal(writes.length, 1, 'Selection writes must run in order');
  finishRead('1');
  assert.equal(await reading, 3, 'A stale disk read cannot override a newer selection');
  writes[0].finish(); await first; await flush();
  writes[1].finish(); await second;
  assert.equal(state.get('dhikr_selected_id'), '3');
  assert.equal(await api.getSelectedDhikrId(), 3);
  assert.equal(reads, 1, 'Focus changes reuse the in-memory selection');
  const bad = selection(root, { getItem: async () => '12garbage' });
  assert.equal(await bad.getSelectedDhikrId(), null);
  await assert.rejects(api.setSelectedDhikrId(-1));
  const unavailable = selection(root, { setItem: async () => { throw new Error('Storage unavailable'); } });
  await unavailable.setSelectedDhikrId(4);
  assert.equal(await unavailable.getSelectedDhikrId(), 4, 'Storage failure must not make the counter open the wrong record');

  let failed = true, imports = 0, systemSettingsOpened = 0;
  const counterPrefs = new Map();
  const errors = [];
  const mockedBackup = {
    hasSafetyBackup: () => true,
    readBackupFile: async () => 'selected-backup', parseBackup: () => [{ id: 1 }],
    importBackup: async () => { imports++; if (failed) throw new Error('Write failed'); },
  };
  const screen = fixture(root, 'app/(dhikr)/settings.tsx', 'default', {
    'react-native': new Proxy({
      Platform: { OS: 'android' },
      Linking: { openSettings: async () => { systemSettingsOpened++; } },
    }, { get: (obj, key) => key in obj ? obj[key] : key }),
    'expo-document-picker': { getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: 'cache/backup.json' }] }) },
    'expo-application': {}, 'sonner-native': { toast: { error: message => errors.push(message), success() {} } },
    '../../src/components/ui/Typography': { Text: 'Text' }, '../../src/components/ui/Button': { Button: 'Button' },
    '../../src/components/AppIcons': new Proxy({}, { get: (_, key) => key }),
    '../../src/components/ConfirmDialog': { ConfirmDialog: 'ConfirmDialog' }, '../../src/components/UpdateCard': { UpdateCard: 'UpdateCard' },

    '../../src/lib/theme': { useTheme: () => ({ theme: 'light', setTheme() {} }), useThemeColors: () => ({}) },
    '../../src/lib/navigationBarSpace': { useNavigationBarSpace: () => 0 },
    '../../src/lib/counterSettings': {
      DEFAULT_COUNTER_SETTINGS: { keepAwake: true, vibration: 'tap' }, VIBRATION_INTERVAL: 33,
      getCounterSettings: async () => ({ keepAwake: counterPrefs.get('keep') !== false, vibration: counterPrefs.get('vibration') ?? 'tap' }),
      setKeepAwakeEnabled: async value => { counterPrefs.set('keep', value); },
      setCounterVibration: async value => { counterPrefs.set('vibration', value); },
    },
    '../../src/lib/backup': mockedBackup,
  }, { now: Date.now() });
  const settle = async () => { await flush(); screen.render(); };
  const node = (type, key, value) => screen.nodes(n => (n.type === type || n.type?.name === type) && n.props[key] === value)[0];
  screen.render(); await settle();
  assert.ok(node('Button', 'label', 'Export'), 'Backup actions are available directly in Settings');
  const keepOn = () => node('Switch', 'accessibilityLabel', 'Keep screen on').props;
  const vibration = label => node('Pressable', 'accessibilityLabel', `Vibration: ${label}`).props;
  const checked = () => ['Off', 'Every tap', 'Every 33'].filter(label => vibration(label).accessibilityState.checked);
  assert.equal(keepOn().value, true, 'Keep screen on defaults to on');
  assert.equal(node('Switch', 'accessibilityLabel', 'Vibration feedback'), undefined, 'The separate vibration switch is gone');
  assert.equal(node('Switch', 'accessibilityLabel', 'Vibrate every 33 taps'), undefined, 'The dependent 33-tap switch is gone');
  assert.deepEqual(checked(), ['Every tap'], 'Vibration defaults to every tap');
  vibration('Every tap').onPress(); await settle();
  assert.equal(counterPrefs.size, 0, 'Choosing the current option saves nothing');
  vibration('Every 33').onPress(); await settle();
  keepOn().onValueChange(false); await settle();
  assert.deepEqual(checked(), ['Every 33']);
  assert.equal(keepOn().value, false);
  vibration('Off').onPress(); await settle();
  assert.deepEqual(checked(), ['Off']);
  assert.deepEqual([...counterPrefs.entries()], [['vibration', 'off'], ['keep', false]], 'Counter settings are saved');
  assert.equal(screen.nodes(n => n.type === 'UpdateCard').length, 1, 'Updates are available directly in Settings');
  node('Pressable', 'accessibilityLabel', 'Manage app permissions').props.onPress();
  assert.equal(systemSettingsOpened, 1, 'Permission management opens system settings directly');
  node('Button', 'label', 'Import').props.onPress(); await settle();
  const dialog = title => node('ConfirmDialog', 'title', title);
  assert.equal(dialog('Import counts').props.visible, true);
  await dialog('Import counts').props.onConfirm(); screen.render();
  assert.equal(dialog('Import counts').props.visible, true, 'Failed imports retain the chosen file for retry');
  assert.equal(dialog('Import counts').props.error, 'Write failed');
  failed = false;
  await dialog('Import counts').props.onConfirm(); screen.render();
  assert.equal(dialog('Import counts').props.visible, false);
  assert.equal(dialog('Import counts').props.error, null);
  assert.equal(imports, 2);
  assert.equal(node('Button', 'label', 'Restore previous data'), undefined);
  assert.equal(errors.length, 0, 'Backup errors stay in the scrollable confirmation');
  screen.dispose();
  console.log('Passed: selection write ordering, stale reads, one shared read, unavailable storage, malformed IDs, and backup failure retry.');
};
