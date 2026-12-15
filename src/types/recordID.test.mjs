// AsRecordIDString reads a record reference in any of the shapes the API gives.
//
// Run: npm test        (node --test, no framework)

import assert from 'node:assert/strict';
import test from 'node:test';

import { AsRecordIDString, RecordIDToString, StringToRecordID } from '../../dist/index.js';

test('a "table:id" string is returned, with an escaped id unescaped', () => {
	assert.equal(AsRecordIDString('machines:m1'), 'machines:m1');
	assert.equal(AsRecordIDString('machines:⟨plant-1⟩'), 'machines:plant-1');
	assert.equal(AsRecordIDString('machines:`plant-1`'), 'machines:plant-1');
	assert.equal(AsRecordIDString('no-table'), 'no-table');
});

test('{Table, ID} and {tb, id} both give the same string', () => {
	assert.equal(AsRecordIDString({ Table: 'machines', ID: 'm1' }), 'machines:m1');
	assert.equal(AsRecordIDString({ tb: 'machines', id: 'm1' }), 'machines:m1');
	assert.equal(AsRecordIDString({ Table: 'machines', ID: '⟨a b⟩' }), 'machines:a b');
	assert.equal(AsRecordIDString({ tb: 'machines', id: 7 }), 'machines:7');
});

test('the existing helpers still agree with it', () => {
	const id = StringToRecordID('machines:m1');
	assert.equal(AsRecordIDString(id), RecordIDToString(id));
	assert.deepEqual(id, { Table: 'machines', ID: 'm1' });
});

test('anything that is not a record reference gives an empty string', () => {
	for (const value of [undefined, null, 5, {}, { Table: '', ID: 'x' }, { tb: 'machines' }, { tb: 'machines', id: {} }, []]) {
		assert.equal(AsRecordIDString(value), '', JSON.stringify(value));
	}
});
