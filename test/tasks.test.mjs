import test from 'node:test';
import assert from 'node:assert/strict';
import {taskDay, taskDone, taskDate} from '../src/frontend/lib/task-dates.mjs';

test('calendar dates stay local while UTC timestamps follow the local clock',()=>{
  const zone=process.env.TZ;
  try {
    process.env.TZ='Europe/Vienna';
    assert.equal(taskDay('2026-07-14T22:30:00Z'),'2026-07-15');
    process.env.TZ='America/Montreal';
    assert.equal(taskDay('2026-07-14T00:30:00Z'),'2026-07-13');
    assert.equal(taskDay('2026-07-14'),'2026-07-14');
    assert.equal(taskDate('2026-07-14').getHours(),0);
    assert.equal(taskDay(''),'');
  } finally { if (zone) process.env.TZ=zone; else delete process.env.TZ; }
});
test('task flags accept numeric and string values',()=>{
  for(const value of [0,'0',false,'false',null])assert.equal(taskDone(value),false);
  for(const value of [1,'1',true,'true'])assert.equal(taskDone(value),true);
});
