import test from 'node:test';
import assert from 'node:assert/strict';
import {buildIndex, computeAverages, currentPeriod} from '../src/frontend/lib/grades.mjs';

test('live grades and manual marks count once, including zero and decimal coefficients', () => {
  const grades = {trimestre1:{Maths:[{note:'0'},{note:'7,5',noteSur:'10',coefficient:'2'},
    {note:20,significatif:true},{note:'12abc'},{note:' '},{note:15,coefficient:0},{note:19,coefficient:-1}]}};
  const marks = [{source:'ed',periode:'trimestre1', matiere:'Maths', note:0},
    {source:'manual',periode:'trimestre1', matiere:'SVT', note:16, coefficient:'0,5'}];
  const result = computeAverages(buildIndex({grades,marks})).trimestre1;
  assert.deepEqual(result.matieres.Maths,{avg:10,counted:2,total:7});
  assert.equal(result.moyenne,13);
});
test('offline mirror retains excluded status and never duplicates manual rows', () => {
  const marks = [{source:'ed',periode:'trimestre2',matiere:'Maths',note:20,non_significatif:'1'},
    {source:'manual',periode:'trimestre2',matiere:'Maths',note:0}];
  const result = computeAverages(buildIndex({grades:{__error:'cold'},marks})).trimestre2;
  assert.deepEqual(result.matieres.Maths,{avg:0,counted:1,total:2});
});
test('parent period respects school dates and the old property spelling', () => {
  assert.equal(currentPeriod({trimetre:{codePeriode:'A002'}}),'trimestre2');
  assert.equal(currentPeriod({trimestre:{codePeriode:'A003'}}),'trimestre3');
  assert.equal(currentPeriod(null,new Date(2026,9,1)),'trimestre1');
});
