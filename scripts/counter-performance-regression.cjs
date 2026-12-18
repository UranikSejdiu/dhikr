/* global __dirname */
// Exercise the actual counter screen with deferred writes and app lifecycle events.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const flush = () => new Promise(resolve => setImmediate(resolve));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function counterFixture(recordCount = 3000) {
  const slots = [];
  let cursor = 0, focus, cleanup, focusedCallback, tree;
  let focused = true, day = '2026-10-10', selected = 1;
  let readCalls = 0, writes = 0, otherRecordReads = 0;
  let failNext = false, rejectNext = false, failReset = false, resetGate = null, readGate = null;
  let keepAwake = false, settings = { keepAwake: true, vibration: 'tap' };
  let writeQueue = Promise.resolve();
  const timers = new Map(), listeners = new Set(), errors = [], feedback = [];
  const persisted = new Map(Array.from({length: recordCount}, (_, index) => {
    const id = index + 1;
    return [id, { id, name: 'Dhikr ' + id, total_count: 0, daily_count: 0,
      daily_limit: id === 1 ? 10 : null, last_reset_date: day }];
  }));
  const same = (a,b) => a && b && a.length === b.length && a.every((v,i)=>Object.is(v,b[i]));
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    useRef(initial) { const index=cursor++; if(!(index in slots)) slots[index]={current:initial}; return slots[index]; },
    useMemo(fn,deps) { const index=cursor++; if(!slots[index]||!same(slots[index].deps,deps)) slots[index]={deps,value:fn()}; return slots[index].value; },
    useCallback(fn,deps) { return hooks.useMemo(()=>fn,deps); },
    useEffect(fn,deps) { const index=cursor++; if(!slots[index]||!same(slots[index].deps,deps)) { slots[index]?.cleanup?.(); slots[index]={deps,cleanup:fn()}; } },
  };
  const haptics = Object.fromEntries(['light','medium','success','warning'].map(kind=>[kind,async()=>feedback.push(kind)]));

  const native = { currentState:'active', addEventListener: (_event,callback) => {
    listeners.add(callback); return {remove:()=>listeners.delete(callback)};
  }};
  const mocks = {
    react:hooks, 'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},
    'react-native':{AppState:native,View:'View',Pressable:'Pressable',ScrollView:'ScrollView',ActivityIndicator:'ActivityIndicator',useWindowDimensions:()=>({fontScale:1,width:390,height:844})},
    'react-native-safe-area-context':{useSafeAreaInsets:()=>({bottom:0})},
    'expo-keep-awake':{
      activateKeepAwakeAsync:async tag=>{assert.equal(tag,'dhikr-counter');keepAwake=true;},
      deactivateKeepAwake:async tag=>{assert.equal(tag,'dhikr-counter');keepAwake=false;},
    },
    '../../src/lib/counterSettings':{
      DEFAULT_COUNTER_SETTINGS:{keepAwake:true,vibration:'tap'},VIBRATION_INTERVAL:33,
      getCounterSettings:async()=>({...settings}),
    },
    'expo-router':{useRouter:()=>({push(){}}),useFocusEffect:fn=>{focus=fn;}},
    'sonner-native':{toast:{error:x=>errors.push(x),success(){}}},
    '../../src/components/ui/Typography':{Text:'Text'},
    '../../src/components/DhikrCounterTitle':{DhikrCounterTitle:'Title'},
    '../../src/components/ConfirmDialog':{ConfirmDialog:'ConfirmDialog'},
    '../../src/components/AppIcons':new Proxy({}, {get:(_target,key)=>key}),
    '../../src/components/Fireworks':{__esModule:true,default:'Fireworks'},

    '../../src/hooks/useHaptics':{useHaptics:()=>haptics},
    '../../src/lib/theme':{useThemeColors:()=>({})},
    '../../src/lib/navigationBarSpace':{useNavigationBarSpace:()=>0},
    '../../src/lib/utils':{withAlpha:x=>x},
    '../../src/lib/dhikrSelection':{getSelectedDhikrId:async()=>selected,setSelectedDhikrId:async id=>{selected=id;},subscribeSelectedDhikrId:()=>()=>{}},
    '../../src/lib/dhikr':{
      todayDate:()=>day,
      async loadDhikrs() {
        readCalls++;
        if(readGate) await readGate.promise;
        return [...persisted.values()].map(row=>{
          if(row.last_reset_date < day) { row.daily_count=0; row.last_reset_date=day; }
          const copy={...row};
          return new Proxy(copy,{get:(target,key)=>{
            if(key==='id' && target.id!==1) otherRecordReads++;
            return target[key];
          }});
        });
      },
      flushDhikrWrites:()=>writeQueue,
      queueDhikrWrite(task) { const result=writeQueue.then(task); writeQueue=result.then(()=>{},()=>{}); return result; },
      async incrementDhikr(id, tapDay) {
        writes++;
        if(failNext) { failNext=false; throw new Error('Disk write failed'); }
        if(rejectNext) { rejectNext=false; return false; }
        const row=persisted.get(id);
        const daily=row.last_reset_date < tapDay ? 0 : row.daily_count;
        if(row.total_count>=Number.MAX_SAFE_INTEGER) return false;
        row.total_count++; row.daily_count=daily+1; row.last_reset_date=tapDay;
        return true;
      },
      async resetDhikr(id) {
        if(failReset) { failReset=false; throw new Error('Reset failed'); }
        if(resetGate) await resetGate.promise;
        const row=persisted.get(id); row.total_count=0; row.daily_count=0; row.last_reset_date=day;
      },
      async resetDhikrToday(id) {
        if(failReset) { failReset=false; throw new Error('Reset failed'); }
        if(resetGate) await resetGate.promise;
        const row=persisted.get(id);
        if(row.last_reset_date===day) row.total_count=Math.max(0,row.total_count-row.daily_count);
        row.daily_count=0; row.last_reset_date=day;
      },
    },
  };
  const module={exports:{}};
  const filename=path.join(root,'app/(dhikr)/index.tsx');
  const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  vm.runInNewContext(code,{
    module,exports:module.exports,
    require:key=>{assert(key in mocks,'Unexpected counter dependency: '+key);return mocks[key];},
    setTimeout:fn=>{const id=Symbol();timers.set(id,fn);return id;},
    clearTimeout:id=>timers.delete(id),
  },{filename});
  function nodes(predicate) {
    const result=[];
    function visit(node) {
      if(Array.isArray(node)) {node.forEach(visit);return;}
      if(!node?.props) return;
      if(predicate(node)) result.push(node);
      visit(node.props.children);
    }
    visit(tree);return result;
  }
  return {
    render() {
      cursor=0;tree=module.exports.default();
      if(focused && focusedCallback!==focus) {cleanup?.();focusedCallback=focus;cleanup=focus();}
    },
    button:label=>nodes(n=>n.props.accessibilityLabel===label)[0]?.props,
    count:()=>nodes(n=>n.props.testID==='dhikr-total-count')[0]?.props.children,
    byTestID:id=>nodes(n=>n.props.testID===id)[0]?.props,
    hasText:text=>nodes(n=>n.type==='Text'&&n.props.children===text).length>0,
    today:()=>({...nodes(n=>n.props.testID==='dhikr-today')[0]?.props.accessibilityValue}),
    stopFireworks:()=>nodes(n=>n.type==='Fireworks')[0]?.props.onComplete(),
    setSettings:next=>{settings={...settings,...next};},
    get keepAwake(){return keepAwake;},
    countProps:()=>nodes(n=>n.props.testID==='dhikr-total-count')[0]?.props,
    dialog:()=>nodes(n=>n.type==='ConfirmDialog')[0]?.props,
    fireworks:()=>nodes(n=>n.type==='Fireworks').length,
    state(next) {native.currentState=next;listeners.forEach(fn=>fn(next));},
    blur() {focused=false;cleanup?.();cleanup=null;focusedCallback=null;},
    focus() {focused=true;this.render();},
    setDay:value=>{day=value;},
    drain:()=>writeQueue,
    fail:()=>{failNext=true;},
    failReset:()=>{failReset=true;},
    reject:()=>{rejectNext=true;},
    holdReset:()=>{resetGate=gate();return resetGate;},
    holdRead:()=>{readGate=gate();return readGate;},
    holdWrites:()=>{const paused=gate();writeQueue=writeQueue.then(()=>paused.promise);return paused;},
    resetVisits:()=>{otherRecordReads=0;},
    get visits(){return otherRecordReads;},
    get writes(){return writes;},
    get reads(){return readCalls;},
    persisted, feedback, errors, timers,
  };
}

async function main() {
  const f=counterFixture();
  f.render();await flush();f.render();f.resetVisits();
  for(let i=0;i<15;i++) f.button('Tap to count').onPress();
  f.render();assert.equal(f.count(),'15','The daily goal never blocks counting');
  await f.drain();f.render();
  assert.equal(f.persisted.get(1).total_count,15);
  assert.equal(f.persisted.get(1).daily_count,15);
  assert.equal(f.writes,15,'Every tap past the goal is persisted');
  assert.equal(f.feedback.filter(x=>x==='light').length,14);
  assert.equal(f.feedback.filter(x=>x==='success').length,1,'Goal completion uses one haptic effect');
  assert.equal(f.feedback.filter(x=>x==='warning').length,0,'Counting past the goal is not a warning');
  assert.equal(f.visits,0,'Taps must not walk the other 2,999 records');
  assert.equal(f.timers.size,1,'Only the midnight refresh timer');

  // Midnight while the counter remains visible must allow the new day's taps.
  f.setDay('2026-10-11');
  f.button('Tap to count').onPress();await f.drain();f.render();
  assert.equal(f.count(),'16');assert.equal(f.persisted.get(1).daily_count,1);
  f.state('background');f.render();
  assert.equal(f.fireworks(),0);assert.equal(f.timers.size,0);
  const reads=f.reads,writes=f.writes;
  f.button('Tap to count').onPress();await f.drain();
  assert.equal(f.reads,reads);assert.equal(f.writes,writes,'Background screens cannot schedule taps');
  f.state('active');await flush();f.render();
  assert.equal(f.reads,reads+1);assert.equal(f.count(),'16');

  const reset=f.holdReset();
  f.button('Reset total').onPress();f.render();
  assert.equal(f.dialog().visible,true);
  assert.equal(f.count(),'16','Opening reset does not change counts');
  f.dialog().onClose();f.render();
  assert.equal(f.count(),'16','Cancelling reset preserves counts');
  f.button('Reset total').onPress();f.render();
  f.failReset();await f.dialog().onConfirm();f.render();
  assert.equal(f.dialog().visible,true,'A failed reset remains available to retry');
  assert.equal(f.count(),'16');
  assert.equal(f.errors.at(-1),'Failed to reset dhikr.');
  const resetting=f.dialog().onConfirm();
  await flush();f.render();
  assert(f.button('Tap to count').disabled);
  f.button('Tap to count').onPress();
  reset.resolve();await resetting;f.render();
  assert.equal(f.count(),'0');
  assert.equal(f.dialog().visible,false);
  f.fail();
  f.button('Tap to count').onPress();f.button('Tap to count').onPress();
  await f.drain();f.render();
  assert.equal(f.count(),'1');assert.equal(f.persisted.get(1).total_count,1);
  assert.equal(f.errors.at(-1),'Failed to save data.');
  f.reject();f.button('Tap to count').onPress();await f.drain();f.render();
  assert.equal(f.count(),'1','A rejected write reverses exactly one optimistic increment');

  // A queued tap retains its calendar day, even when another tap follows after midnight.
  const paused=f.holdWrites();
  f.fail();f.button('Tap to count').onPress();
  f.setDay('2026-10-12');f.button('Tap to count').onPress();
  paused.resolve();await f.drain();f.render();
  assert.equal(f.count(),'2');assert.equal(f.persisted.get(1).daily_count,1);

  // A stale read completing after blur cannot restore old screen data.
  const late=f.holdRead();
  f.state('background');f.state('active');await flush();
  f.blur();late.resolve();await flush();f.render();
  assert.equal(f.count(),'2');
  f.focus();await flush();f.render();
  assert.equal(f.count(),'2');
  f.button('Next').onPress();f.render();assert.equal(f.count(),'0');
  f.button('Tap to count').onPress();await f.drain();f.render();assert.equal(f.count(),'1');
  f.button('Previous').onPress();f.render();assert.equal(f.count(),'2');
  // A confirmation always targets the named record, even if selection changes.
  f.button('Reset total').onPress();f.render();
  f.button('Next').onPress();f.render();
  await f.dialog().onConfirm();f.render();
  assert.equal(f.count(),'1');assert.equal(f.persisted.get(1).total_count,0);
  assert.equal(f.persisted.get(2).total_count,1);
  f.persisted.get(2).total_count=Number.MAX_SAFE_INTEGER;
  f.blur();f.focus();await flush();f.render();
  const maximumWrites=f.writes;
  f.button('Tap to count').onPress();await f.drain();f.render();
  assert.equal(f.count(),Number.MAX_SAFE_INTEGER.toLocaleString("en"));
  assert.equal(f.writes,maximumWrites,'Maximum counts must not enqueue an unsafe increment');
  assert.equal(f.errors.at(-1),'Maximum count reached. Edit or reset this counter to continue.');
  assert(f.countProps().adjustsFontSizeToFit,'Large counts shrink within the tap target');
  assert.equal(f.countProps().numberOfLines,1);
  f.blur();
  assert.equal(f.timers.size,0);
  const single=counterFixture(1);
  single.render();await flush();single.render();
  assert.equal(single.button('Previous'),undefined);
  assert.equal(single.button('Next'),undefined);
  assert.ok(single.button('Choose a dhikr: Dhikr 1'),'A single counter still opens My Dhikrs');
  single.button('Tap to count').onPress();await single.drain();single.render();
  single.setDay('2026-10-11');
  const [midnight] = single.timers.values();
  midnight();await flush();single.render();
  assert.equal(single.persisted.get(1).daily_count,0,'An open counter rolls over without a tap');
  assert.equal(single.count(),'1','The main counter keeps the lifetime total across midnight');
  assert.equal(single.button('Undo last tap'),undefined);
  assert.equal(single.button('Tap to count').accessibilityValue.text,'1 in total, 0 of 10 today');
  single.fail();single.button('Tap to count').onPress();await single.drain();single.render();
  assert.equal(single.count(),'1','A failed write rolls back only its own tap');
  single.blur();
  await goalVibrationAndResetChecks();
  console.log('Passed: rapid counts past the daily goal, O(1) tap work across 3,000 records, single goal celebration, total as the main count, vibration modes, reset today and reset all, keep-awake, midnight, reset isolation, rollback, background cleanup, selection, and stale-read cancellation.');
}
async function goalVibrationAndResetChecks() {
  const tap=(fx,times=1)=>{for(let i=0;i<times;i++) fx.button('Tap to count').onPress();};
  const g=counterFixture(2);
  g.render();await flush();g.render();
  assert.equal(g.keepAwake,true,'The screen stays on by default while the counter is focused');
  assert.deepEqual(g.today(),{min:0,max:10,now:0,text:'0 of 10 today'},'Today and the goal are visible on the counter');

  // Counting past the goal: the celebration fires once, on the tap that reaches it.
  tap(g,9);g.render();
  assert.equal(g.fireworks(),0);
  assert.equal(g.byTestID('dhikr-goal-progress').style.width,'90%');
  tap(g);g.render();
  assert.equal(g.fireworks(),1,'Reaching the goal celebrates');
  g.stopFireworks();
  tap(g,15);await g.drain();g.render();
  assert.equal(g.count(),'25');
  assert.equal(g.persisted.get(1).daily_count,25,'Taps past the goal are saved');
  assert.deepEqual(g.today(),{min:0,max:10,now:10,text:'25 of 10 today'});
  assert.equal(g.byTestID('dhikr-goal-progress').style.width,'100%');
  assert.equal(g.fireworks(),0,'Counting past the goal does not celebrate again');
  assert.equal(g.feedback.filter(x=>x==='success').length,1,'One goal haptic');
  assert.equal(g.feedback.filter(x=>x==='warning').length,0);
  assert.equal(g.errors.length,0);

  // The total is the main count; there is no session count.
  assert.equal(g.hasText('Total'),true,'The big number is labelled Total');
  assert.equal(g.hasText('This session'),false);
  assert.equal(g.button('Reset session'),undefined,'There is no session reset');
  assert.equal(g.byTestID('dhikr-total'),undefined,'The small Total card is gone');

  // Every tap: a light tick, and a stronger buzz when today's count reaches a multiple of 33.
  let before=g.feedback.length;
  tap(g,8);await g.drain();g.render();
  assert.equal(g.persisted.get(1).daily_count,33);
  assert.deepEqual(g.feedback.slice(before),[...Array(7).fill('light'),'medium'],'Every tap mode ticks and buzzes at 33');
  // Every 33: taps are silent, only the 33 buzz.
  g.setSettings({vibration:'every33'});g.blur();g.focus();await flush();g.render();
  before=g.feedback.length;
  tap(g,33);await g.drain();g.render();
  assert.deepEqual(g.feedback.slice(before),['medium'],'Every 33 mode is silent apart from the cue at 66');
  // Off: no vibration at all.
  g.setSettings({vibration:'off'});g.blur();g.focus();await flush();g.render();
  before=g.feedback.length;
  tap(g,33);await g.drain();g.render();
  assert.deepEqual(g.feedback.slice(before),[],'Off never vibrates');
  assert.equal(g.count(),'99');

  // Reset today removes today's taps from today and from the total; earlier days stay.
  g.persisted.get(1).total_count+=1000;
  g.setSettings({vibration:'every33'});g.blur();g.focus();await flush();g.render();
  assert.equal(g.count(),'1,099');
  g.button('Reset today').onPress();g.render();
  assert.equal(g.dialog().title,'Reset today’s count?');
  assert.match(g.dialog().message,/removed from today and from the total/);
  assert.equal(g.dialog().confirmLabel,'Reset today');
  await g.dialog().onConfirm();g.render();
  assert.equal(g.dialog().visible,false);
  assert.equal(g.persisted.get(1).daily_count,0);
  assert.equal(g.persisted.get(1).total_count,1000,'Reset today takes today off the total');
  assert.equal(g.count(),'1,000','The screen matches the saved total');
  assert.equal(g.today().text,'0 of 10 today');
  before=g.feedback.length;
  tap(g,10);await g.drain();g.render();
  assert.equal(g.fireworks(),1,'After resetting today, reaching the goal celebrates again');
  assert.deepEqual(g.feedback.slice(before),['success'],'Every 33 mode still buzzes for the goal');
  g.stopFireworks();
  // Off still celebrates the goal on screen, without vibrating.
  g.setSettings({vibration:'off'});g.blur();g.focus();await flush();g.render();
  g.button('Reset today').onPress();g.render();await g.dialog().onConfirm();g.render();
  before=g.feedback.length;
  tap(g,10);await g.drain();g.render();
  assert.equal(g.fireworks(),1);
  assert.deepEqual(g.feedback.slice(before),[],'Off does not vibrate for the goal');
  g.button('Reset total').onPress();g.render();
  assert.equal(g.dialog().title,'Reset total?');
  assert.match(g.dialog().message,/Today’s count and the total count/);
  assert.equal(g.dialog().confirmLabel,'Reset total');
  await g.dialog().onConfirm();g.render();
  assert.equal(g.persisted.get(1).total_count,0);
  assert.equal(g.persisted.get(1).daily_count,0);
  assert.equal(g.count(),'0');
  assert.equal(g.hasText('Tap to count'),true,'An empty counter says what it does');
  assert.equal(g.today().text,'0 of 10 today');
  assert.equal(g.persisted.get(2).total_count,0);

  // Keep-awake follows focus, the app state and the setting.
  g.state('background');assert.equal(g.keepAwake,false,'Backgrounding releases the screen');
  g.state('active');await flush();assert.equal(g.keepAwake,true);
  g.blur();assert.equal(g.keepAwake,false,'Leaving the counter releases the screen');
  g.setSettings({keepAwake:false});g.focus();await flush();g.render();
  assert.equal(g.keepAwake,false,'The setting can turn keep-awake off');
  g.setSettings({keepAwake:true});g.blur();g.focus();await flush();
  assert.equal(g.keepAwake,true);
  g.blur();
}

module.exports = main;
if (require.main === module) main().catch(error=>{console.error(error);process.exitCode=1;});
