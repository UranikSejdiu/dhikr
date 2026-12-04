// Exercise Arrange, Save order and Cancel with delayed and failed SQLite writes.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(root) {
  const slots = [];
  let cursor = 0;
  let focus;
  let focusedCallback;
  let cleanup;
  let tree;
  const writes = [];
  const errors = [];
  const initial = [1, 2, 3].map(id => ({
    id, name: `Dhikr ${id}`, total_count: 0, daily_count: 0, daily_limit: null,
  }));
  let day = '2026-11-28', stateListener;
  const appState = { currentState: 'active', addEventListener(_, fn) { stateListener = fn; return { remove() { stateListener = undefined; } }; } };
  initial[0] = { ...initial[0], last_reset_date: day, daily_count: 3, daily_limit: 3, total_count: 12 };
  let persisted = initial;
  let read = async () => persisted;
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const hooks = {
    memo: component => component,
    useState(value) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof value === 'function' ? value() : value;
      return [slots[index], next => {
        slots[index] = typeof next === 'function' ? next(slots[index]) : next;
      }];
    },
    useRef(value) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: value };
      return slots[index];
    },
    useMemo(fn, deps) {
      const index = cursor++;
      if (!slots[index] || !same(slots[index].deps, deps)) slots[index] = { deps, value: fn() };
      return slots[index].value;
    },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
  };
  const element = (type, props) => ({ type, props });

  const mocks = {
    '../../src/lib/actionErrorOptions': { actionErrorOptions: { duration: Infinity } },
    '../../src/components/ui/Typography': { Text: 'Text', TextInput: 'TextInput' },
    react: hooks,
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    'react-native': {
      FlatList: 'FlatList', View: 'View', Text: 'Text', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator',
      AppState: appState, Alert: {}, BackHandler: { addEventListener: () => ({ remove() {} }) },
    },
    'react-native-sortables': { default: { Grid: 'DragList', Handle: 'Handle' }, __esModule: true },
    'react-native-reanimated': {
      __esModule: true,
      default: { ScrollView: 'ScrollView' },
      useAnimatedRef: () => hooks.useRef(null),
      LinearTransition: { duration: () => ({}) },
    },
    'expo-router': { useRouter: () => ({ push() {} }), useFocusEffect: fn => { focus = fn; } },
    'sonner-native': { toast: { error: message => errors.push(message) } },
    '../../src/components/AppIcons': new Proxy({}, { get: (_target, name) => name }),
    '../../src/components/ui/Button': { Button: 'Button', IconButton: 'IconButton' },
    '../../src/components/ui/Card': { Card: 'Card' },
    '../../src/components/ui/AnchoredMenu': {
      AnchoredMenu: 'AnchoredMenu',
      useAnchoredMenu: () => ({ triggerRef: { current: null }, anchor: null, open() {}, close() {} }),
    },
    '../../src/components/DhikrModal': { DhikrModal: 'DhikrModal' },
    '../../src/components/ConfirmDialog': { ConfirmDialog: 'ConfirmDialog' },

    '../../src/lib/theme': { useThemeColors: () => ({}) },
    '../../src/lib/navigationBarSpace': { useNavigationBarSpace: () => 0 },
    '../../src/lib/utils': { cn: (...values) => values.filter(Boolean).join(' ') },
    '../../src/hooks/useHaptics': { useHaptics: () => ({ light: async () => {}, warning: async () => {} }) },
    '../../src/lib/dhikrSelection': { setSelectedDhikrId: async () => {}, clearSelectedDhikrIdIfMissing: async () => {} },
    '../../src/lib/dhikr': {
      flushDhikrWrites: async () => {},
      todayDate: () => day,
      loadDhikrs: () => read(),
      deleteDhikr: async id => { persisted = persisted.filter(item => item.id !== id); },
      reorderDhikrs: order => new Promise((resolve, reject) => {
        writes.push({
          order,
          finish: error => {
            if (error) reject(error);
            else {
              persisted = order.map(id => persisted.find(item => item.id === id));
              resolve();
            }
          },
        });
      }),
    },
  };
  const filename = path.join(root, 'app/(dhikr)/list.tsx');
  const js = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports,setTimeout,clearTimeout){${js}\n})`, { filename })(name => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
    return mocks[name];
  }, module, module.exports, () => 1, () => {});
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return undefined;
    if (Array.isArray(node)) return node.map(child => find(child, predicate)).find(Boolean);
    return predicate(node) ? node : find(node.props?.children, predicate);
  };
  const list = () => find(tree, node => ['FlatList','DragList'].includes(node.type)).props;
  const button = label => find(tree, node =>
    (node.type === 'Button' && node.props.label === label) ||
    (node.type === 'Pressable' && node.props.accessibilityLabel === label)
  ).props;
  return {
    render() {
      cursor = 0;
      tree = module.exports.default();
      if (focusedCallback !== focus) {
        cleanup?.();
        focusedCallback = focus;
        cleanup = focus();
      }
    },
    list, button,
    nextDay() { appState.currentState = 'background'; stateListener(); day = '2026-11-29'; appState.currentState = 'active'; stateListener(); },
    rowValue(id) {
      const item = list().data.find(value => value.id === id);
      const row = list().renderItem({ item, index: list().data.indexOf(item) });
      return find(row.type(row.props), node => node.type === 'Pressable' && node.props.accessibilityLabel === 'Open ' + item.name).props.accessibilityValue.text;
    },
    rowText(id) {
      const item = list().data.find(value => value.id === id);
      const row = list().renderItem({ item, index: list().data.indexOf(item) });
      return find(row.type(row.props), node => node.type === 'Text' && node.props.children === 'Today');
    },
    dialog: () => find(tree, node => node.type === 'ConfirmDialog').props,
    deleteFromMenu(id) {
      const item = list().data.find(value => value.id === id);
      const row = list().renderItem({ item, index: list().data.indexOf(item) });
      const menu = find(row.type(row.props), node => node.type === 'AnchoredMenu');
      assert.ok(menu, 'Each row must offer an actions menu');
      const deleteAction = menu.props.items.find(action => action.key === 'delete');
      assert.ok(deleteAction, 'The actions menu must offer delete');
      deleteAction.onPress();
    },
    order: () => list().data.map((item, index) => ({
      id: item.id, position: list().renderItem({ item, index }).props.index
    })).sort((a, b) => a.position - b.position).map(item => item.id),
    preview(ids) {
      list().onOrderChange({ keyToIndex: Object.fromEntries(ids.map((id, index) => [id, index])) });
    },
    drop(ids) { list().onDragEnd({ indexToKey: ids.map(String) }); },
    positions: () => list().data.map((item, index) =>
      list().renderItem({ item, index }).props.index + 1),
    move(id, direction) {
      const item = list().data.find(value => value.id === id);
      list().renderItem({ item, index: list().data.indexOf(item) }).props.onMove(id, direction);
    },
    refocus() { cleanup?.(); cleanup = focus(); },
    setRead(fn) { read = fn; },
    writes, errors,
  };
}

module.exports = async function verifyDhikrList(root) {
  const screen = fixture(root);
  screen.render(); await flush(); screen.render();
  assert.deepEqual(screen.order(), [1, 2, 3]);
  assert(screen.rowText(1), 'Today’s count stays visible for dhikrs without a daily limit');

  screen.button('Arrange').onPress(); screen.render();
  assert.match(screen.rowValue(1), /3 today of 3, goal met, 12 total/);
  screen.nextDay(); screen.render();
  assert.equal(screen.rowValue(1), '0 today of 3, 12 total');
  const original = screen.list().data;
  screen.list().onDragStart(2); screen.render();
  screen.preview([1, 3, 2]); screen.render();
  assert.deepEqual(screen.positions(), [1, 3, 2]);
  screen.preview([3, 1, 2]); screen.render();
  assert.deepEqual(screen.positions(), [2, 3, 1]);
  assert.equal(screen.list().data, original, 'Preview numbering keeps drag data stable');
  screen.drop([3, 1, 2]); screen.render();
  assert.deepEqual(screen.positions(), [2, 3, 1]);
  assert.equal(screen.list().data, original, 'Dropping keeps the mounted grid in place');
  assert.deepEqual(screen.order(), [3, 1, 2], 'A drag can cross multiple rows');
  screen.preview([1, 2, 3]); screen.drop([1, 2, 3]); screen.render();
  screen.move(2, -1); screen.render();
  assert.deepEqual(screen.order(), [2, 1, 3]);
  assert.equal(screen.writes.length, 0, 'Preview moves must not write');
  screen.move(3, -1); screen.move(3, -1); screen.render();
  assert.deepEqual(screen.order(), [3, 2, 1], 'Rapid taps must use the latest draft order');
  screen.button('Cancel').onPress(); screen.render();
  assert.deepEqual(screen.order(), [1, 2, 3], 'Cancel must restore the persisted order');
  assert.equal(screen.writes.length, 0);

  screen.button('Arrange').onPress(); screen.render();
  screen.list().onDragStart(0); screen.render();
  screen.preview([2, 3, 1]); screen.drop([2, 3, 1]); screen.render();
  assert.deepEqual(screen.order(), [2, 3, 1], 'Dropping keeps the proposed order for another drag');
  screen.refocus(); await flush(); screen.render();
  assert.deepEqual(screen.order(), [1, 2, 3], 'Leaving Arrange discards the unsaved drop');
  assert.equal(screen.writes.length, 0);

  screen.button('Arrange').onPress(); screen.render();
  screen.list().onDragStart(1); screen.render();
  screen.preview([1, 3, 2]); screen.render();
  assert.deepEqual(screen.positions(), [1, 3, 2]);
  screen.preview([2, 1, 3]); screen.render();
  assert.deepEqual(screen.positions(), [2, 1, 3], 'Reversing a drag restores crossed rows immediately');
  await screen.button('Save order').onPress();
  await screen.button('Save order').onPress();
  assert.equal(screen.writes.length, 0, 'Saving during a drop waits for its final order');
  screen.drop([2, 1, 3]); screen.render();
  assert.deepEqual(screen.writes.map(write => write.order), [[2, 1, 3]]);
  screen.move(2, 1);
  screen.button('Cancel').onPress();
  screen.button('Saving…').onPress();
  assert.equal(screen.writes.length, 1, 'Saving must lock additional moves and duplicate writes');
  screen.writes[0].finish();
  await flush(); screen.render();
  assert.deepEqual(screen.order(), [2, 1, 3]);

  screen.button('Arrange').onPress(); screen.render();
  screen.move(1, -1); screen.render();
  const failed = screen.button('Save order').onPress(); screen.render();
  screen.writes[1].finish(new Error('SQLite write failed'));
  await failed; screen.render();
  assert.deepEqual(screen.order(), [1, 2, 3], 'A failed save keeps its draft visible');
  assert.deepEqual(screen.errors, ['Failed to reorder.']);
  const retry = screen.button('Save order').onPress();
  screen.writes[2].finish();
  await retry; screen.render();
  assert.deepEqual(screen.order(), [1, 2, 3]);
  screen.button('Arrange').onPress(); screen.render();
  await screen.button('Save order').onPress(); screen.render();
  assert.equal(screen.writes.length, 3, 'Saving without changes must not write');

  let finishRead;
  screen.setRead(() => new Promise(resolve => { finishRead = resolve; }));
  screen.refocus(); await flush(); screen.render();
  finishRead(screen.list().data);
  await flush(); screen.render();
  assert.deepEqual(screen.order(), [1, 2, 3], 'Refocus reloads the persisted order');

  screen.deleteFromMenu(2); screen.render();
  assert.equal(screen.dialog().visible, true);
  assert.deepEqual(screen.order(), [1, 2, 3], 'Requesting deletion must not write');
  screen.dialog().onClose(); screen.render();
  assert.equal(screen.dialog().visible, false);
  assert.deepEqual(screen.order(), [1, 2, 3], 'Cancelling deletion preserves records');
  screen.deleteFromMenu(2); screen.render();
  await screen.dialog().onConfirm(); screen.render();
  assert.deepEqual(screen.order(), [1, 3], 'Confirmation removes only the selected record');
  assert.equal(screen.dialog().visible, false);
};

if (require.main === module) {
  module.exports(path.resolve(__dirname, '..'))
    .then(() => console.log('Dhikr Arrange mode passed'))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
